import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from '@/data';
import { loadAround, unreadEventsForChat, unreadLanding } from '@/transcript';

type Visit = { chat: string; context: string } & ReturnType<typeof unreadLanding>;

type Input = {
  state: WorkspaceState;
  chatId: string | null | undefined;
  loadingChat: boolean;
  context: string;
};

function visitFor(stored: Visit | null, { state, chatId, loadingChat, context }: Input) {
  if (!chatId) return null;
  if (loadingChat || !state.view || (stored?.chat === chatId && stored.context === context))
    return stored;
  return {
    chat: chatId,
    context,
    ...unreadLanding(
      unreadEventsForChat(state.attention, chatId),
      new Set(state.view.entries.map((entry) => String(entry.id))),
    ),
  };
}

export function useUnreadVisit(input: Input) {
  const { state, chatId, loadingChat } = input;
  const [stored, setStored] = useState<Visit | null>(null);
  const visit = visitFor(stored, input);
  if (visit !== stored) setStored(visit);

  const here = visit && visit.chat === chatId ? visit : null;
  const anchorEntry = here?.anchor ?? null;
  const client = useQueryClient();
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
    anchor: anchorEntry?.messageKey ?? null,
    anchorPending: !anchorLoaded && anchorFailed !== `${chatId}:${anchorEntry?.entryId}`,
    boundary: here?.oldest?.entryId ?? null,
    boundaryAboveWindow: !!here?.earlier,
    showBoundary: () => {
      if (here?.earlier) setStored({ ...here, anchor: here.oldest, earlier: false });
    },
  };
}
