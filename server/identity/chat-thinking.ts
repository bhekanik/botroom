import type { Store } from '../store/index.ts';

export const THINKING_LEVELS = ['low', 'medium', 'high'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export type ThinkingChange = {
  setting: 'chat_thinking';
  chatId: string;
  value: ThinkingLevel | null;
  expectedRevision: number;
};
export type ChatThinking = { override: ThinkingLevel | null; revision: number };

type Db = Pick<Store, 'db'>;

export const chatThinkingKey = (chatId: string) => `chat_thinking:${chatId}`;

const isThinkingLevel = (value: unknown): value is ThinkingLevel =>
  THINKING_LEVELS.some((level) => level === value);

export function createChatThinking({ db }: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS chat_thinking(chatId TEXT PRIMARY KEY,level TEXT NOT NULL)');
}

export function readChatThinking({ db }: Db, chatId: string): ThinkingLevel | null {
  const row = db.prepare('SELECT level FROM chat_thinking WHERE chatId=?').get(chatId);
  return isThinkingLevel(row?.level) ? row.level : null;
}

function writeChatThinking({ db }: Db, chatId: string, level: ThinkingLevel | null): void {
  if (level === null) db.prepare('DELETE FROM chat_thinking WHERE chatId=?').run(chatId);
  else
    db.prepare(
      'INSERT INTO chat_thinking VALUES (?,?) ON CONFLICT(chatId) DO UPDATE SET level=excluded.level',
    ).run(chatId, level);
}

export function assertThinkingChange(
  change: { chatId?: string; value: unknown; expectedRevision?: number | null },
  actor: string,
): void {
  if (actor === 'bot') throw new Error('Only a person can change the thinking level.');
  if (!change.chatId) throw new Error('Choose a conversation first.');
  if (!Number.isSafeInteger(change.expectedRevision))
    throw new Error('Thinking level requires its exact revision.');
  if (change.value !== null && !isThinkingLevel(change.value))
    throw new Error('Choose low, medium or high, or null for automatic.');
}

export function changeChatThinking(
  store: Pick<Store, 'db' | 'changePreference'>,
  { chatId, value, expectedRevision }: Omit<ThinkingChange, 'setting'>,
  actor: string,
) {
  return store.changePreference(
    chatThinkingKey(chatId),
    value,
    () => readChatThinking(store, chatId),
    (next) => writeChatThinking(store, chatId, next),
    { expectedRevision, actor },
  );
}

export function allChatThinking({ db }: Db): (chatId: string) => ChatThinking {
  const levels = new Map(
    db
      .prepare('SELECT chatId,level FROM chat_thinking')
      .all()
      .map((row) => [row.chatId, row.level]),
  );
  const revisions = new Map(
    db
      .prepare(
        "SELECT setting, MAX(id) AS revision FROM preference_audit WHERE setting>='chat_thinking:' AND setting<'chat_thinking;' GROUP BY setting",
      )
      .all()
      .map((row) => [row.setting, Number(row.revision)]),
  );
  return (chatId) => {
    const level = levels.get(chatId);
    return {
      override: isThinkingLevel(level) ? level : null,
      revision: revisions.get(chatThinkingKey(chatId)) ?? 0,
    };
  };
}
