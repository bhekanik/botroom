import type { DatabaseSync } from 'node:sqlite';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { Store } from '../store/index.ts';
import type { Doctor } from './doctor.ts';

export const CLOSED_CASE_DAYS = 90;
export const AUDIT_DAYS = 365;
const DAY = 86_400_000;
const CLOSED = "('healed','gave_up','not_retried','superseded','stopped','skipped','off')";
const STILL_CLOSING = `(c.status='superseded' AND c.reason IN ('later_handoff','judged_done','judged_unfinished')
  AND EXISTS (SELECT 1 FROM runs r WHERE r.id=c.runId)
  AND NOT EXISTS (SELECT 1 FROM runs r JOIN runs n ON n.chatId=r.chatId WHERE r.id=c.runId AND (n.created>r.created OR (n.created=r.created AND n.rowid>r.rowid))))`;
const EXPIRED_CASES = `FROM doctor_cases c WHERE c.status IN ${CLOSED} AND c.updated<? AND NOT ${STILL_CLOSING}`;
const AUDIT = "(caseId IS NULL OR type='skipped')";
const DUE_CASES_SQL = `SELECT 1 ${EXPIRED_CASES} LIMIT 1`;
const DUE_AUDIT_SQL = `SELECT 1 FROM doctor_events WHERE at<? AND ${AUDIT} LIMIT 1`;

export class DoctorRetention {
  declare store: Store;
  declare db: DatabaseSync;
  declare doctor: Doctor;
  declare now: () => number;
  constructor(store: Store, doctor: Doctor, { now = doctor.now }: { now?: () => number } = {}) {
    Object.assign(this, { store, db: store.db, doctor, now });
    this.db.exec(`CREATE INDEX IF NOT EXISTS doctor_cases_updated ON doctor_cases(updated);
      CREATE INDEX IF NOT EXISTS doctor_events_at ON doctor_events(at);`);
  }

  cutoffs(): { cases: number; audit: number } {
    const now = this.now();
    return { cases: now - CLOSED_CASE_DAYS * DAY, audit: now - AUDIT_DAYS * DAY };
  }

  due(): boolean {
    const { cases, audit } = this.cutoffs();
    return (
      !!this.db.prepare(DUE_CASES_SQL).get(cases) || !!this.db.prepare(DUE_AUDIT_SQL).get(audit)
    );
  }

  run(): { cases: number; events: number } {
    if (!this.due()) return { cases: 0, events: 0 };
    const { cases: caseCutoff, audit: auditCutoff } = this.cutoffs();
    return this.doctor.tx(() => {
      const list = (
          this.db.prepare(`SELECT c.id ${EXPIRED_CASES}`).all(caseCutoff) as { id: string }[]
        ).map((row) => row.id),
        ids = JSON.stringify(list);
      const gone = this.db
        .prepare(
          `DELETE FROM doctor_events WHERE caseId IN (SELECT value FROM json_each(?)) AND type<>'skipped'`,
        )
        .run(ids).changes as number;
      this.db
        .prepare('DELETE FROM doctor_case_refs WHERE caseId IN (SELECT value FROM json_each(?))')
        .run(ids);
      this.doctor.judge?.forget(list);
      const cases = this.db
        .prepare('DELETE FROM doctor_cases WHERE id IN (SELECT value FROM json_each(?))')
        .run(ids).changes as number;
      const events =
        gone +
        (this.db.prepare(`DELETE FROM doctor_events WHERE at<? AND ${AUDIT}`).run(auditCutoff)
          .changes as number);
      if (cases || events) this.doctor.event(null, WORKSPACE_OWNER, 'pruned', { cases, events });
      return { cases, events };
    });
  }
}
