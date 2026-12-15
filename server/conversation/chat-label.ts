import type { ChatRow, Store } from '../store/index.ts';

export type ChatGroups = {
  groupOfChat(chatId: string): string | null;
  get(id: string): { name: string | null } | null;
};

export function chatLabel(
  store: Pick<Store, 'bot'>,
  groups: ChatGroups | null | undefined,
  chat: Pick<ChatRow, 'id' | 'botId' | 'title'>,
): string {
  if (chat.title) return chat.title;
  const groupId = groups?.groupOfChat(chat.id);
  const group = groupId ? groups!.get(groupId) : null;
  return group ? group.name || 'Untitled group' : store.bot(chat.botId).name;
}
