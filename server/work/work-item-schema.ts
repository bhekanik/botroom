import { initializeStandingTaint } from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';

export function initializeWorkItems(db: DatabaseSync): void {
  initializeStandingTaint(db);
  db.exec(`CREATE TABLE IF NOT EXISTS work_items(
        id TEXT PRIMARY KEY, botId TEXT NOT NULL, account TEXT NOT NULL, chatId TEXT,
        title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
        doneWhen TEXT NOT NULL, nextAction TEXT, nextActionAt INTEGER, waitingOn TEXT,
        authority TEXT NOT NULL, priority INTEGER NOT NULL, evidence TEXT,
        dedupeKey TEXT, revision INTEGER NOT NULL, source TEXT NOT NULL,
        created INTEGER NOT NULL, updated INTEGER NOT NULL, closed INTEGER,
        lastRunId TEXT, lastOutcome TEXT
      );
      CREATE INDEX IF NOT EXISTS work_items_bot_status ON work_items(botId, account, status, updated);
      CREATE UNIQUE INDEX IF NOT EXISTS work_items_dedupe ON work_items(botId, dedupeKey) WHERE dedupeKey IS NOT NULL;
      CREATE TABLE IF NOT EXISTS work_item_actions(taskId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_outcomes(
        runId TEXT PRIMARY KEY, chatId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL,
        outcome TEXT NOT NULL, reason TEXT, nextAction TEXT, waitingOn TEXT, wakeAt INTEGER,
        evidence TEXT, workItemId TEXT, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS work_item_nudges(
        workItemId TEXT NOT NULL, runId TEXT NOT NULL, revision INTEGER NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY(workItemId, runId)
      );
      CREATE INDEX IF NOT EXISTS work_item_nudges_item ON work_item_nudges(workItemId, created);`);
  const columns = db.prepare('PRAGMA table_info(work_items)').all();
  if (!columns.some((column) => column.name === 'editedAt'))
    db.exec('ALTER TABLE work_items ADD COLUMN editedAt INTEGER');
}
