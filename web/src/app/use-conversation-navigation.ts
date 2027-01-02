import { useCallback } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { conversationOf, deskOpen, errorMessage, type WorkspaceState } from '@/data';
import { latestChat } from '@/live';
import { useToast } from '@/components';
import type { WorkspaceSearch } from '@/routes';
import { isOwnView, type WorkspaceRoute } from './workspace-route';
import { carryDraft, useDeskRoute } from './use-desk-route';

function waitingTarget(state: WorkspaceState | undefined, botId: string, openId: string | null) {
  const waiting = state?.bots.find((bot) => bot.id === botId)?.roster?.waiting;
  if (!state || !waiting) return null;
  if (waiting.chatId === openId) return 'here';
  const desk = conversationOf(state, botId);
  return waiting.card || waiting.chatId !== desk?.id ? waiting : null;
}

export function useConversationNavigation({
  route,
  state,
  settled,
  chatGone,
  search,
  panelSheet,
}: {
  route: WorkspaceRoute;
  state: WorkspaceState | undefined;
  settled: boolean;
  chatGone: boolean;
  search: WorkspaceSearch;
  panelSheet: boolean;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const { id, routeBot, routeChat, groupId } = route;
  const openChat = useCallback(
    (botId: string, chatId: string | null, card?: string) => {
      const keep = ({ panel }: WorkspaceSearch) => (!panelSheet && panel ? { panel } : {});
      void navigate(
        chatId
          ? {
              to: '/b/$botId/c/$chatId',
              params: { botId, chatId },
              search: (prev) => (card ? { card, ...keep(prev) } : keep(prev)),
            }
          : { to: '/b/$botId', params: { botId }, search: keep },
      );
    },
    [panelSheet, navigate],
  );
  const openDesk = useCallback(
    async (botId: string, carry?: WorkspaceSearch) => {
      const { chatId } = await deskOpen(botId);
      carryDraft(botId, chatId);
      if (carry)
        void navigate({
          to: '/b/$botId/c/$chatId',
          params: { botId, chatId },
          search: carry,
          replace: true,
        });
      else openChat(botId, chatId);
      await client.invalidateQueries({ queryKey: ['state'] });
      return chatId;
    },
    [openChat, navigate, client],
  );
  const ownConversation = useCallback(
    (botId: string) => {
      const target = state?.bots.find((b) => b.id === botId);
      return !!target && !target.access?.limited && !target.access?.groupOnly;
    },
    [state],
  );
  const openOwnConversation = useCallback(
    (botId: string) => {
      const desk = state && conversationOf(state, botId);
      if (desk) {
        carryDraft(botId, desk.id);
        openChat(botId, desk.id);
        return;
      }
      void openDesk(botId).catch((error) =>
        toast.show(errorMessage(error, 'Couldn’t open this conversation.')),
      );
    },
    [state, openChat, openDesk, toast],
  );
  const openBot = useCallback(
    (botId: string, target: 'attention' | 'conversation' = 'attention') => {
      if (target === 'conversation' && state && ownConversation(botId)) {
        if (conversationOf(state, botId)?.id !== routeChat) openOwnConversation(botId);
        return;
      }
      const waiting = waitingTarget(state, botId, routeChat);
      if (waiting === 'here') return;
      if (waiting) openChat(botId, waiting.chatId, waiting.card ?? undefined);
      else if (ownConversation(botId)) openOwnConversation(botId);
      else openChat(botId, state ? (latestChat(state, botId)?.id ?? null) : null);
    },
    [openChat, state, routeChat, openOwnConversation, ownConversation],
  );
  const openGroup = useCallback(
    (target: string) => {
      if (target === groupId) return;
      const card = state?.groups.find((g) => g.id === target)?.roster?.waiting?.card;
      void navigate({
        to: '/g/$groupId',
        params: { groupId: target },
        search: card ? { card } : {},
      });
    },
    [navigate, state, groupId],
  );
  const openNewGroup = useCallback(() => {
    void navigate({ to: '/g/$groupId', params: { groupId: 'new' } });
  }, [navigate]);
  const openHome = useCallback(() => {
    void navigate({ to: '/' });
  }, [navigate]);

  useDeskRoute({
    state,
    settled,
    chatGone,
    routeBot,
    routeChat,
    ownView: isOwnView({ id, groupId }),
    ownConversation,
    openDesk,
    search,
  });

  return { openChat, openDesk, openBot, openGroup, openNewGroup, openHome };
}
