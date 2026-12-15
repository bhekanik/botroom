import type { DatabaseSync } from 'node:sqlite';

export function initializeWakeRuns(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS wake_runs (
    id TEXT PRIMARY KEY, workItemId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL,
    dueAt INTEGER NOT NULL, deskChatId TEXT, taskChatId TEXT, runId TEXT,
    status TEXT NOT NULL, content TEXT, error TEXT, created INTEGER NOT NULL,
    UNIQUE(workItemId, dueAt)
  );
  CREATE INDEX IF NOT EXISTS wake_runs_desk ON wake_runs(deskChatId, created);
  CREATE INDEX IF NOT EXISTS wake_runs_status ON wake_runs(status, created);`);
  const columns = db
    .prepare('PRAGMA table_info(wake_runs)')
    .all()
    .map((column) => column.name);
  for (const [name, sql] of [
    ['trigger', "ALTER TABLE wake_runs ADD COLUMN trigger TEXT NOT NULL DEFAULT 'due'"],
    ['watchId', 'ALTER TABLE wake_runs ADD COLUMN watchId TEXT'],
    ['fingerprint', 'ALTER TABLE wake_runs ADD COLUMN fingerprint TEXT'],
    ['reply', 'ALTER TABLE wake_runs ADD COLUMN reply TEXT'],
  ] as const) {
    if (!columns.includes(name)) db.exec(sql);
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS wake_runs_watch ON wake_runs(watchId, fingerprint) WHERE watchId IS NOT NULL',
  );
}
