import type { DatabaseSync } from 'node:sqlite';
import { runAtDeadline } from './run-slices.ts';
import type { RunRow, RunUsageRow, ThreadRow } from './rows.ts';

export const LATEST_RUN_IDS =
  "SELECT r.id FROM chats c JOIN runs r ON r.rowid = (SELECT rowid FROM runs WHERE chatId=c.id AND status!='unsent' ORDER BY created DESC,rowid DESC LIMIT 1)";

export function latestRunsByChat(db: DatabaseSync): Map<string, RunRow> {
  const now = Date.now();
  const rows = db
    .prepare(
      "SELECT r.* FROM chats c JOIN runs r ON r.rowid = (SELECT rowid FROM runs WHERE chatId=c.id AND status!='unsent' ORDER BY created DESC,rowid DESC LIMIT 1)",
    )
    .all() as RunRow[];
  return new Map(rows.map((run): [string, RunRow] => [run.chatId, runAtDeadline(run, now)]));
}

export function threadsByChat(db: DatabaseSync): Map<string, ThreadRow> {
  const rows = db.prepare('SELECT * FROM threads').all() as ThreadRow[];
  return new Map(rows.map((thread): [string, ThreadRow] => [thread.chatId, thread]));
}

export function runUsageByLatestRun(db: DatabaseSync): Map<string, RunUsageRow> {
  const rows = db
    .prepare(
      `SELECT runId,modelCalls,inputTokens,cacheReadTokens,cacheWriteTokens,outputTokens,firstPromptTokens FROM run_usage WHERE runId IN (${LATEST_RUN_IDS})`,
    )
    .all() as (RunUsageRow & { runId: string })[];
  return new Map(rows.map(({ runId, ...usage }): [string, RunUsageRow] => [runId, usage]));
}
