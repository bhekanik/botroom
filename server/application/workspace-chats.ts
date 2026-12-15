import { CHAT_STATUS_FIELDS, ChatStatus } from '../../contracts/index.ts';
import type { Privacy } from '../access/index.ts';
import type { ChatRows } from '../notifications/index.ts';

type Listed = { id: string };
type ChatRowSource = (chatId: string) => Promise<() => ((account: string) => Listed) | null>;

export function withGroup<Row extends Listed>(
  row: Row,
  grouped: boolean,
  privacy: Pick<Privacy, 'groupOfChat'>,
) {
  return { ...row, groupId: grouped ? privacy.groupOfChat(row.id) : null };
}

export function chatStatus(row: Record<string, unknown>) {
  return ChatStatus.parse(
    Object.fromEntries(CHAT_STATUS_FIELDS.map((field) => [field, row[field] ?? null])),
  );
}

export function createChatRowReader({
  runtime,
  privacy,
}: {
  runtime: { chatRows?: ChatRowSource | null; groups?: object | null };
  privacy: Privacy;
}) {
  const source = runtime.chatRows;
  if (!source) return null;
  return async (chatId: string): Promise<() => ChatRows | null> => {
    const prepare = await source(chatId);
    return () => {
      const rows = prepare();
      if (!rows) return null;
      const scoped = privacy.view();
      return (account) => {
        if (!scoped.visible(account).chats.has(chatId)) return null;
        return chatStatus(withGroup(rows(account), !!runtime.groups, scoped));
      };
    };
  };
}
