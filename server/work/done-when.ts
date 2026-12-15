import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from './units.ts';

export class DoneWhen {
  declare db: DatabaseSync;
  declare now: Clock;
  constructor(store: { db: DatabaseSync }, now: Clock = Date.now) {
    this.db = store.db;
    this.now = now;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS run_done_when (rootRunId TEXT PRIMARY KEY, doneWhen TEXT NOT NULL, createdAt INTEGER NOT NULL)',
    );
    this.db.exec(`CREATE TABLE IF NOT EXISTS work_owner_corrections (
      workItemId TEXT PRIMARY KEY REFERENCES work_items(id) ON DELETE CASCADE,
      rootRunId TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      runId TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      receiptToken TEXT NOT NULL, scope TEXT NOT NULL, policyRevision INTEGER NOT NULL,
      originalDoneWhen TEXT NOT NULL, doneWhen TEXT NOT NULL)`);
  }
  set(rootRunId: string, doneWhen: string | null): void {
    if (doneWhen === null) {
      this.db.prepare('DELETE FROM run_done_when WHERE rootRunId=?').run(rootRunId);
      return;
    }
    this.db
      .prepare(
        'INSERT INTO run_done_when(rootRunId,doneWhen,createdAt) VALUES (?,?,?) ON CONFLICT(rootRunId) DO UPDATE SET doneWhen=excluded.doneWhen',
      )
      .run(rootRunId, doneWhen, this.now());
  }
  get(rootRunId: string): string | null {
    return (
      (
        this.db.prepare('SELECT doneWhen FROM run_done_when WHERE rootRunId=?').get(rootRunId) as
          | { doneWhen: string }
          | undefined
      )?.doneWhen ?? null
    );
  }
}
