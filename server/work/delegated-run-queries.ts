import type { DatabaseSync } from 'node:sqlite';
import { CHILD_RUNS_OF_ROOT } from './delegated-run-records.ts';
import type { DelegatedTask, TaskRequestScope } from './delegated-run-records.ts';
import type { Clock } from './units.ts';

export function removeOrphans(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chats'").get())
    return 0;
  return db
    .prepare(`DELETE FROM delegated_runs WHERE parentChatId NOT IN (SELECT id FROM chats)
      OR (childChatId IS NOT NULL AND childChatId NOT IN (SELECT id FROM chats))`)
    .run().changes;
}

export function count(db: DatabaseSync, rootRunId: string): number {
  return (
    db.prepare(`SELECT ${CHILD_RUNS_OF_ROOT} AS n`).get(rootRunId, rootRunId) as {
      n: number;
    }
  ).n;
}

export function activeAtLevel(
  db: DatabaseSync,
  now: Clock,
  rootRunId: string,
  parentChatId: string,
): number {
  return (
    db
      .prepare(`SELECT COUNT(*) AS n FROM delegated_runs d JOIN chats p ON p.id=d.parentChatId JOIN chats owner ON owner.id=?
      WHERE d.rootRunId=? AND d.status='running' AND json_array_length(p.lineage)=json_array_length(owner.lineage)
      AND (d.mode='background' OR EXISTS (SELECT 1 FROM runs r WHERE r.id=d.parentRunId AND r.status='running' AND r.deadline>?)
        OR EXISTS (SELECT 1 FROM runs r WHERE r.chatId=d.childChatId AND r.rootRunId=d.rootRunId AND r.status='running' AND r.deadline>?))`)
      .get(parentChatId, rootRunId, now(), now()) as { n: number }
  ).n;
}

export function backgroundExchanges(
  db: DatabaseSync,
  chatId: string,
  account: string,
  since: number,
) {
  return db
    .prepare(`SELECT requestId, childChatId, targetBotId, status FROM delegated_runs
      WHERE parentChatId=? AND mode='background' AND requester=? AND startedAt>=?`)
    .all(chatId, account, since) as Pick<
    DelegatedTask,
    'requestId' | 'childChatId' | 'targetBotId' | 'status'
  >[];
}

export function runningTaskOf(db: DatabaseSync, childChatId: string, account: string) {
  return db
    .prepare(
      "SELECT * FROM delegated_runs WHERE childChatId=? AND requester=? AND mode='background' AND status='running' ORDER BY startedAt DESC, rowid DESC LIMIT 1",
    )
    .get(childChatId, account) as DelegatedTask | undefined;
}

export function outstanding(db: DatabaseSync): DelegatedTask[] {
  return db
    .prepare(`SELECT * FROM delegated_runs d WHERE mode='background' AND status<>'cancelled'
      AND NOT EXISTS (SELECT 1 FROM delivery_receipts r WHERE r.source='delegate' AND r.sourceId=d.requestId) ORDER BY d.rowid`)
    .all() as DelegatedTask[];
}

export function pendingTeammateScopes(db: DatabaseSync, only?: string): TaskRequestScope[] {
  return db
    .prepare(`SELECT parentChatId,requester,scope,stopEpoch FROM delegated_runs d WHERE (?1 IS NULL OR parentChatId=?1) AND mode='background' AND status<>'cancelled'
      AND NOT EXISTS (SELECT 1 FROM delivery_receipts r WHERE r.source='delegate' AND r.sourceId=d.requestId)`)
    .all(only ?? null) as TaskRequestScope[];
}

export function busyTaskOf(
  db: DatabaseSync,
  parentChatId: string,
  targetBotId: string,
  exceptRequestId: string,
) {
  return outstanding(db).find(
    (row) =>
      row.parentChatId === parentChatId &&
      row.targetBotId === targetBotId &&
      row.requestId !== exceptRequestId,
  );
}
