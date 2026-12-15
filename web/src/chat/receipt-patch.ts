import type { QueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from '@/data';

export function patchableReceipt(state: WorkspaceState, ids: readonly number[]): boolean {
  const attention = state.attention;
  if (!attention) return false;
  const unread = new Set(attention.unread.map((event) => event.id));
  const replies = new Set(
    attention.received.filter((event) => event.kind === 'reply').map((event) => event.id),
  );
  return ids.every((id) => unread.has(id) && replies.has(id));
}

export function withReceipt(
  state: WorkspaceState,
  chatId: string,
  ids: readonly number[],
): WorkspaceState {
  const attention = state.attention;
  if (!attention) return state;
  const read = new Set(ids);
  const marked = attention.unread.filter((event) => read.has(event.id)).length;
  if (!marked) return state;
  const items = attention.items.filter(
    (item) => !(item.kind === 'result' && item.eventId !== null && read.has(item.eventId)),
  );
  const chat = state.chats.find((c) => c.id === chatId);
  const desks = new Set(
    state.chats
      .filter((c) => c.botId === chat?.botId && c.kind === 'desk' && !c.groupId)
      .map((c) => c.id),
  );
  const repliesLeft = items.some((item) => item.kind === 'result' && desks.has(item.chatId));
  return {
    ...state,
    bots: state.bots.map((bot) =>
      bot.id === chat?.botId && bot.roster?.signal === 'reply' && !repliesLeft
        ? { ...bot, roster: { ...bot.roster, signal: null, waiting: null } }
        : bot,
    ),
    attention: {
      ...attention,
      items,
      unread: attention.unread.filter((event) => !read.has(event.id)),
      chats: attention.chats.map((c) =>
        c.chatId === chatId
          ? {
              ...c,
              unread: Math.max(0, c.unread - marked),
              replies: Math.max(0, c.replies - marked),
            }
          : c,
      ),
    },
  };
}

export function applyReceipt(client: QueryClient, chatId: string, ids: readonly number[]) {
  for (const query of client.getQueryCache().findAll({ queryKey: ['state'] })) {
    const current = client.getQueryData<WorkspaceState>(query.queryKey);
    const next = current && withReceipt(current, chatId, ids);
    const stale = query.state.isInvalidated;
    if (next && next !== current) client.setQueryData(query.queryKey, next);
    if (stale || !next || next === current)
      void client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' });
  }
}
