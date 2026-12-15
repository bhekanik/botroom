import { WORKSPACE_OWNER } from '../../access/index.ts';

import type { DatabaseSync } from 'node:sqlite';

type AccountRow = { account: string };

export class Requesters {
  declare db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS run_requesters (rootRunId TEXT PRIMARY KEY, account TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_requesters (scheduleId TEXT PRIMARY KEY, account TEXT NOT NULL);`);
  }
  recordRun(rootRunId: string, account: string = WORKSPACE_OWNER) {
    this.db.prepare('INSERT OR IGNORE INTO run_requesters VALUES (?,?)').run(rootRunId, account);
  }
  root(rootRunId: unknown): string {
    return (
      (typeof rootRunId === 'string' &&
        (
          this.db.prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(rootRunId) as
            | AccountRow
            | undefined
        )?.account) ||
      WORKSPACE_OWNER
    );
  }
  recorded(rootRunId: unknown): string | null {
    return (
      (typeof rootRunId === 'string' &&
        (
          this.db.prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(rootRunId) as
            | AccountRow
            | undefined
        )?.account) ||
      null
    );
  }
  accountsInChat(chatId: string): Array<string | null> {
    return (
      this.db
        .prepare(
          'SELECT DISTINCT q.account FROM runs r LEFT JOIN run_requesters q ON q.rootRunId=r.rootRunId WHERE r.chatId=?',
        )
        .all(chatId) as Array<{ account: string | null }>
    ).map((row) => row.account ?? null);
  }
  run(runId: string): string {
    return this.root(
      (
        this.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId) as
          | { rootRunId: string }
          | undefined
      )?.rootRunId,
    );
  }
  recordSchedule(scheduleId: string, account: string = WORKSPACE_OWNER) {
    this.db
      .prepare('INSERT OR IGNORE INTO schedule_requesters VALUES (?,?)')
      .run(scheduleId, account);
  }
  schedule(scheduleId: string): string {
    return (
      (
        this.db
          .prepare('SELECT account FROM schedule_requesters WHERE scheduleId=?')
          .get(scheduleId) as AccountRow | undefined
      )?.account || WORKSPACE_OWNER
    );
  }
}
