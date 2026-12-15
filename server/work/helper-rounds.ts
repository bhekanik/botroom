import { DELIVERY_KEY_SQL } from './helper-run-records.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { DelegatedAuthority } from './delegated-run-records.ts';
import type { Timestamp } from './units.ts';

export type ResumedAuthority = {
  parentRunId: string;
  rootRunId: string;
  authority: DelegatedAuthority;
  now: Timestamp;
};

export function roundOf(db: DatabaseSync, rowId: string): number {
  return (
    (
      db.prepare('SELECT round FROM helper_runs WHERE id=?').get(rowId) as
        | { round: number }
        | undefined
    )?.round ?? 0
  );
}

export function resumeHelper(
  db: DatabaseSync,
  rowId: string,
  { parentRunId, rootRunId, authority, now }: ResumedAuthority,
): boolean {
  return (
    db
      .prepare(
        `UPDATE helper_runs AS h SET status='running', mode='background', round=round+1, parentRunId=?, rootRunId=?,
        toolsJson=?, authority=?, authorityJson=?, labelsJson=?, resultJson=NULL, artifactIdsJson=NULL,
        errorCode=NULL, trailJson=NULL, endedAt=NULL, startedAt=?
         WHERE id=? AND status='blocked' AND mode<>'work_held'
        AND EXISTS (SELECT 1 FROM delivery_receipts d WHERE d.source='helper' AND d.sourceId=${DELIVERY_KEY_SQL} AND d.result='delivered')`,
      )
      .run(
        parentRunId,
        rootRunId,
        JSON.stringify(Object.keys(authority.tools)),
        authority.authority ?? 'read',
        JSON.stringify(authority),
        JSON.stringify(authority.labels),
        now,
        rowId,
      ).changes === 1
  );
}
