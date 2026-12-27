import type { Attention } from '@/data';

export type UnreadEvent = { id: number; messageKey: string };

export function unreadItemEventsForChat(
  attention: Attention | null | undefined,
  chatId: string | null | undefined,
): UnreadEvent[] {
  if (!attention || !chatId) return [];
  const events: UnreadEvent[] = [];
  for (const item of attention.items) {
    if (item.chatId !== chatId) continue;
    if (item.kind !== 'result' && item.kind !== 'failure') continue;
    const eventId = item.eventId;
    if (
      typeof eventId !== 'number' ||
      !Number.isSafeInteger(eventId) ||
      eventId <= 0 ||
      !item.messageKey
    )
      continue;
    events.push({ id: eventId, messageKey: item.messageKey });
  }
  return events.sort((a, b) => a.id - b.id);
}

export function unreadEventsForChat(
  attention: Attention | null | undefined,
  chatId: string | null | undefined,
): UnreadEvent[] {
  if (!attention || !chatId) return [];
  const direct = attention.unread;
  const chatTotal = attention.chats.find((chat) => chat.chatId === chatId)?.unread ?? 0;
  if (direct.length >= chatTotal) return direct;
  const items = unreadItemEventsForChat(attention, chatId);
  if (!items.length) return direct;
  const byId = new Map<number, UnreadEvent>();
  for (const event of items) byId.set(event.id, event);
  for (const event of direct) byId.set(event.id, event);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function firstUnreadEntry(
  unread: { messageKey: string }[],
): { messageKey: string; entryId: string } | null {
  for (const event of unread) {
    try {
      const parsed: unknown = JSON.parse(event.messageKey);
      if (Array.isArray(parsed) && (typeof parsed[0] === 'string' || typeof parsed[0] === 'number'))
        return { messageKey: event.messageKey, entryId: String(parsed[0]) };
    } catch {}
  }
  return null;
}

export function unreadLanding(
  unread: { messageKey: string }[],
  loaded: ReadonlySet<string>,
): {
  anchor: ReturnType<typeof firstUnreadEntry>;
  oldest: ReturnType<typeof firstUnreadEntry>;
  earlier: boolean;
} {
  const oldest = firstUnreadEntry(unread);
  if (!oldest || loaded.has(oldest.entryId)) return { anchor: oldest, oldest, earlier: false };
  const inWindow = unread.filter((event) => {
    const entry = firstUnreadEntry([event]);
    return !!entry && loaded.has(entry.entryId);
  });
  return { anchor: firstUnreadEntry(inWindow), oldest, earlier: true };
}
