import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { WorkspaceState } from '@/data';
import { useToast } from '@/components';
import type { WorkspaceSearch } from '@/routes';
import { saveLast } from '@/workspace-context';
import { opensAppConnections } from '../../../contracts/display/waiting-words.ts';
import { chatGoneRoute, lostRoute, type LostRoute } from './lost-route';
import type { WorkspaceRoute } from './workspace-route';

export function useRouteGuards({
  route,
  state,
  settled,
  chatGone,
}: {
  route: WorkspaceRoute;
  state: WorkspaceState | undefined;
  settled: boolean;
  chatGone: boolean;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const { id, routeBot, routeChat, groupId } = route;
  const announced = useRef<string | null>(null);
  const leave = useCallback(
    ({ key, message, backToBot }: LostRoute) => {
      const botFollowsLostChat = key.startsWith('bot:') && announced.current?.startsWith('chat:');
      if (!botFollowsLostChat && announced.current !== key) {
        announced.current = key;
        toast.show(message);
      }
      if (backToBot)
        void navigate({ to: '/b/$botId', params: { botId: backToBot }, replace: true });
      else void navigate({ to: '/', replace: true });
    },
    [toast, navigate],
  );
  useEffect(() => {
    if (chatGone && routeBot && routeChat) leave(chatGoneRoute(routeBot, routeChat));
  }, [chatGone, routeBot, routeChat, leave]);
  useEffect(() => {
    if (!state || !settled || chatGone) return;
    const lost = lostRoute(state, { id, routeBot, routeChat, groupId });
    if (lost) leave(lost);
  }, [state, settled, chatGone, id, routeBot, routeChat, groupId, leave]);
  useEffect(() => {
    if (id === '/' || (routeChat && !chatGone)) announced.current = null;
  }, [id, routeChat, chatGone]);
  useEffect(() => {
    if (routeBot) saveLast({ botId: routeBot, chatId: routeChat });
  }, [routeBot, routeChat]);
}

export function useAppConnectionsCard(card: WorkspaceSearch['card']) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!card || !opensAppConnections(card)) return;
    void navigate({
      to: '.',
      search: (prev) => ({ ...prev, card: undefined, settings: 'app-connections' }),
      replace: true,
    });
  }, [card, navigate]);
}
