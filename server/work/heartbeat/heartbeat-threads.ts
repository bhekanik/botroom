import type { DatabaseSync } from 'node:sqlite';

const RECENT_MS = 8 * 24 * 60 * 60_000;

export const heartbeatTasksFor = (
  db: DatabaseSync,
  deskChatId: string,
  now = Date.now(),
): string[] =>
  (
    db
      .prepare(
        `SELECT h.taskChatId FROM heartbeat_runs h JOIN chats c ON c.id=h.taskChatId
         WHERE h.deskChatId=? AND (h.created>=? OR EXISTS
           (SELECT 1 FROM policy_cards p WHERE p.chatId=h.taskChatId))`,
      )
      .all(deskChatId, now - RECENT_MS) as { taskChatId: string }[]
  ).map((row) => row.taskChatId);

export const heartbeatDeskOf = (db: DatabaseSync, taskChatId: string): string | null =>
  (
    db
      .prepare(
        'SELECT deskChatId FROM heartbeat_runs WHERE taskChatId=? AND deskChatId IS NOT NULL',
      )
      .get(taskChatId) as { deskChatId: string } | undefined
  )?.deskChatId ?? null;
