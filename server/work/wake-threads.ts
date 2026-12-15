import type { DatabaseSync } from 'node:sqlite';

export const wakeTasksFor = (db: DatabaseSync, deskChatId: string): string[] =>
  (
    db
      .prepare(
        'SELECT w.taskChatId FROM wake_runs w JOIN chats c ON c.id=w.taskChatId WHERE w.deskChatId=?',
      )
      .all(deskChatId) as { taskChatId: string }[]
  ).map((row) => row.taskChatId);

export const wakeDeskOf = (db: DatabaseSync, taskChatId: string): string | null =>
  (
    db
      .prepare('SELECT deskChatId FROM wake_runs WHERE taskChatId=? AND deskChatId IS NOT NULL')
      .get(taskChatId) as { deskChatId: string } | undefined
  )?.deskChatId ?? null;

export function recentWakeReplies(
  db: DatabaseSync,
  scope: {
    deskChatId: string;
    botId: string;
    account: string;
    workItemId: string | undefined;
    watchId: string | null;
    pageRevision: number | undefined;
  },
) {
  if (!scope.workItemId || (scope.pageRevision !== undefined && scope.pageRevision !== 1))
    return [];
  return db
    .prepare(`SELECT created AS at, substr(reply,1,1200) AS text FROM wake_runs
    WHERE deskChatId=? AND botId=? AND account=? AND workItemId=? AND watchId IS ?
      AND status='delivered' AND reply IS NOT NULL AND created>=?
    ORDER BY created DESC, rowid DESC LIMIT 4`)
    .all(
      scope.deskChatId,
      scope.botId,
      scope.account,
      scope.workItemId,
      scope.watchId,
      Date.now() - 86400000,
    ) as { at: number; text: string }[];
}
