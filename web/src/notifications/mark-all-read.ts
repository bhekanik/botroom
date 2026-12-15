import type { WorkspaceState } from '@/data';

export type GroupReadMark = { groupId: string; through: number; replyAt: number };

export function unreadGroups(state: Pick<WorkspaceState, 'groups'>): GroupReadMark[] {
  return state.groups
    .filter((group) => group.unread > 0)
    .map((group) => ({
      groupId: group.id,
      through: Math.max(0, group.lastMessageId),
      replyAt: Math.max(0, group.botReplyAt ?? 0),
    }));
}

export function unreadThrough(
  state: Pick<WorkspaceState, 'attention' | 'chats' | 'bots' | 'groups'>,
): number | null {
  let through: number | null = state.groups.some((group) => group.unread > 0) ? 1 : null;
  const items = state.attention?.items;
  if (!items?.length) return through;
  const chats = new Map(state.chats.map((chat) => [chat.id, chat]));
  const bots = new Set(state.bots.map((bot) => bot.id));
  for (const item of items) {
    const id = item.eventId;
    if (item.kind !== 'result' || id === null || !Number.isSafeInteger(id) || id < 1) continue;
    const chat = chats.get(item.chatId);
    if (!chat || !bots.has(chat.botId)) continue;
    if (through === null || id > through) through = id;
  }
  return through;
}
