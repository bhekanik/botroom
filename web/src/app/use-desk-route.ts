import { useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { composerKey, conversationOf, drafts, errorMessage, type WorkspaceState } from '@/data';
import { useToast } from '@/components';
import type { WorkspaceSearch } from '@/routes';

export function carryDraft(botId: string, chatId: string) {
  const pending = drafts.get(composerKey(botId));
  if (!pending) return;
  drafts.set(composerKey(chatId), pending);
  drafts.delete(composerKey(botId));
}

export function useDeskRoute({
  state,
  settled,
  chatGone,
  routeBot,
  routeChat,
  ownView,
  ownConversation,
  openDesk,
  search,
}: {
  state: WorkspaceState | undefined;
  settled: boolean;
  chatGone: boolean;
  routeBot: string | null;
  routeChat: string | null;
  ownView: boolean;
  ownConversation: (botId: string) => boolean;
  openDesk: (botId: string, carry?: WorkspaceSearch) => Promise<string>;
  search: WorkspaceSearch;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const opening = useRef<string | null>(null);
  useEffect(() => {
    if (!state || !settled || chatGone) return;
    if (!routeBot || routeChat || ownView) return;
    if (!ownConversation(routeBot)) return;
    const desk = conversationOf(state, routeBot);
    if (desk) {
      carryDraft(routeBot, desk.id);
      void navigate({
        to: '/b/$botId/c/$chatId',
        params: { botId: routeBot, chatId: desk.id },
        search,
        replace: true,
      });
      return;
    }
    if (opening.current === routeBot) return;
    opening.current = routeBot;
    let live = true;
    void openDesk(routeBot, search)
      .catch((error) => {
        if (live) toast.show(errorMessage(error, 'Couldn’t open this conversation.'));
      })
      .finally(() => {
        if (opening.current === routeBot) opening.current = null;
      });
    return () => {
      live = false;
    };
  }, [
    state,
    settled,
    chatGone,
    routeBot,
    routeChat,
    ownView,
    ownConversation,
    openDesk,
    search,
    navigate,
    toast,
  ]);
}
