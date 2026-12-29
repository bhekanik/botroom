import { useEffect, useMemo, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { stateKey, type WorkspaceState } from '@/data';
import { isRestored } from '@/live';
import { loadAround, unreadEventsForChat, unreadLanding } from '@/transcript';

type Visit = { chat: string; context: string } & ReturnType<typeof unreadLanding>;

type Input = {
  state: WorkspaceState;
  chatId: string | null | undefined;
  loadingChat: boolean;
  context: string;
};

function pendingInbox(client: QueryClient, { state, chatId, loadingChat }: Input) {
  if (!chatId || loadingChat || !state.attention?.context || state.attention.unread.length) return;
  const held = client.getQueryState<WorkspaceState>(stateKey(chatId));
  if (!held?.isInvalidated || held.data !== state || isRestored(chatId) || isRestored(null)) return;
  const home = client.getQueryState<WorkspaceState>(stateKey(null));
  if (!home?.isInvalidated || home.status !== 'success' || home.dataUpdatedAt < held.dataUpdatedAt)
    return;
  const inbox = home.data?.attention;
  if (inbox?.context === state.attention.context) return inbox;
}

function visitFor(
  stored: Visit | null,
  { state, chatId, loadingChat, context }: Input,
  attention: WorkspaceState['attention'],
) {
  if (!chatId) return null;
  if (loadingChat || !state.view || (stored?.chat === chatId && stored.context === context))
    return stored;
  return {
    chat: chatId,
    context,
    ...unreadLanding(
      unreadEventsForChat(attention, chatId),
      new Set(state.view.entries.map((entry) => String(entry.id))),
    ),
  };
}

export function useUnreadVisit(input: Input) {
  const { state, chatId, loadingChat } = input;
  const client = useQueryClient();
  const inbox = pendingInbox(client, input);
  const attention = useMemo(
    () =>
      inbox && state.attention
        ? { ...state.attention, items: inbox.items, chats: inbox.chats }
        : state.attention,
    [inbox, state.attention],
  );
  const [stored, setStored] = useState<Visit | null>(null);
  const visit = visitFor(stored, input, attention);
  if (visit !== stored) setStored(visit);

  const here = visit && visit.chat === chatId ? visit : null;
  const anchorEntry = here?.anchor ?? null;
  const anchorLoaded =
    !anchorEntry || !!state.view?.entries.some((entry) => String(entry.id) === anchorEntry.entryId);
  const [anchorFailed, setAnchorFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!chatId || loadingChat || !anchorEntry || anchorLoaded) return;
    let live = true;
    void loadAround(client, chatId, { entry: anchorEntry.entryId }).then((ok) => {
      if (live && !ok) setAnchorFailed(`${chatId}:${anchorEntry.entryId}`);
    });
    return () => {
      live = false;
    };
  }, [client, chatId, loadingChat, anchorEntry, anchorLoaded]);

  return {
    attention,
    anchor: anchorEntry?.messageKey ?? null,
    anchorPending: !anchorLoaded && anchorFailed !== `${chatId}:${anchorEntry?.entryId}`,
    boundary: here?.oldest?.entryId ?? null,
    boundaryAboveWindow: !!here?.earlier,
    showBoundary: () => {
      if (here?.earlier) setStored({ ...here, anchor: here.oldest, earlier: false });
    },
  };
}
