import { ensureDeliveryReceipts } from './delivery-receipts.ts';

import type { DatabaseSync } from 'node:sqlite';

export function initializeDelegatedRuns(db: DatabaseSync): void {
  ensureDeliveryReceipts(db);
  db.exec(`CREATE TABLE IF NOT EXISTS delegated_runs (
      id TEXT PRIMARY KEY, rootRunId TEXT NOT NULL, parentChatId TEXT NOT NULL, childChatId TEXT, targetBotId TEXT NOT NULL,
      requestId TEXT NOT NULL UNIQUE, authorityJson TEXT, labelsJson TEXT, status TEXT NOT NULL, errorCode TEXT,
      startedAt INTEGER NOT NULL, endedAt INTEGER);
      CREATE INDEX IF NOT EXISTS delegated_runs_root ON delegated_runs(rootRunId);`);
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(delegated_runs)')
      .all()
      .map((column) => column.name),
  );
  for (const [name, type] of Object.entries({
    mode: "TEXT NOT NULL DEFAULT 'inline'",
    parentRunId: 'TEXT',
    requester: 'TEXT',
    scope: 'TEXT',
    stopEpoch: 'INTEGER',
    goal: 'TEXT',
    resultJson: 'TEXT',
    continuationRunId: 'TEXT',
    historyText: 'TEXT',
    deliveryText: 'TEXT',
    inputTextsJson: 'TEXT',
  })) {
    if (!columns.has(name)) db.exec(`ALTER TABLE delegated_runs ADD COLUMN ${name} ${type}`);
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS delegated_runs_parent_mode ON delegated_runs(parentChatId,mode,status)',
  );
}
