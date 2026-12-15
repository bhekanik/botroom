import type { DatabaseSync } from 'node:sqlite';

export type QuestionMetricsOptions = {
  account: string;
  canSeeBot?: (botId: string) => boolean;
  now?: number;
  windowMs?: number;
};

const TABLES = ['conversation_requests', 'intent_questions', 'question_feedback'];
const DAY_MS = 24 * 60 * 60 * 1000;

export function unneededQuestions(
  db: DatabaseSync,
  {
    account,
    canSeeBot = () => true,
    now = Date.now(),
    windowMs = 30 * DAY_MS,
  }: QuestionMetricsOptions,
) {
  const since = now - windowMs;
  const present = TABLES.every((name) =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name),
  );
  const asked = !present
    ? []
    : (
        db
          .prepare(
            `SELECT c.botId, f.requestId IS NOT NULL AS marked FROM (
          SELECT 'conversation-'||id AS requestId, chatId, created FROM conversation_requests
            WHERE account=? AND status NOT IN ('draft','not_asked')
          UNION ALL
          SELECT 'intent-'||id, chatId, created FROM intent_questions
        ) q JOIN chats c ON c.id=q.chatId
        LEFT JOIN question_feedback f ON f.requestId=q.requestId AND f.account=?
        WHERE q.created>=? AND q.created<=?`,
          )
          .all(account, account, since, now) as { botId: string; marked: number }[]
      ).filter((row) => canSeeBot(row.botId));
  const unneeded = asked.filter((row) => row.marked).length;
  return {
    window: { since, until: now, days: Math.round(windowMs / DAY_MS) },
    asked: asked.length,
    unneeded,
    rate: asked.length ? unneeded / asked.length : null,
  };
}
