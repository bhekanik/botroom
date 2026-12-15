import type { DatabaseSync } from 'node:sqlite';

export function initializeHelperRuns(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS helper_reports(
      chatId TEXT PRIMARY KEY, runId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL,
      summary TEXT NOT NULL, findings TEXT NOT NULL, limitations TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS helper_runs(
      id TEXT PRIMARY KEY, deskChatId TEXT NOT NULL, childChatId TEXT NOT NULL UNIQUE, parentRunId TEXT NOT NULL, rootRunId TEXT NOT NULL, anchorId TEXT,
      profile TEXT, goal TEXT NOT NULL, doneWhen TEXT, inputsJson TEXT, toolsJson TEXT, authority TEXT NOT NULL, authorityJson TEXT, labelsJson TEXT,
      requester TEXT NOT NULL, budgetJson TEXT, mode TEXT NOT NULL, dedupeKey TEXT, status TEXT NOT NULL, progress TEXT, resultJson TEXT, artifactIdsJson TEXT,
      errorCode TEXT, errorText TEXT, sourceEntryId TEXT, workItemId TEXT, startedAt INTEGER NOT NULL, endedAt INTEGER, createdAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS helper_runs_desk ON helper_runs(deskChatId, createdAt);
      CREATE INDEX IF NOT EXISTS helper_runs_status ON helper_runs(status);
      CREATE INDEX IF NOT EXISTS helper_runs_root ON helper_runs(rootRunId);`);
  const columns = (db.prepare('PRAGMA table_info(helper_runs)').all() as { name: string }[]).map(
    (column) => column.name,
  );
  const added = {
    modelJson: 'TEXT',
    startedBy: "TEXT NOT NULL DEFAULT 'bot'",
    trailJson: 'TEXT',
    round: 'INTEGER NOT NULL DEFAULT 0',
  };
  for (const [name, type] of Object.entries(added))
    if (!columns.includes(name)) db.exec(`ALTER TABLE helper_runs ADD COLUMN ${name} ${type}`);
  if (columns.includes('deadline')) db.exec('ALTER TABLE helper_runs DROP COLUMN deadline');
}
