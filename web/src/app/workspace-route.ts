import { useRouterState } from '@tanstack/react-router';

export type WorkspaceRoute = {
  id: string;
  routeBot: string | null;
  routeChat: string | null;
  groupId: string | null;
};

const OWN_VIEWS = new Set(['/', '/search', '/doctor', '/logs']);
export const isOwnView = (route: Pick<WorkspaceRoute, 'id' | 'groupId'>) =>
  OWN_VIEWS.has(route.id) || !!route.groupId;

export function useWorkspaceRoute(): WorkspaceRoute {
  const id = useRouterState({ select: (s) => s.matches.at(-1)?.routeId ?? '__root__' });
  const botId = useRouterState({
    select: (s) => (s.matches.at(-1)?.params as { botId?: string } | undefined)?.botId ?? null,
  });
  const chatId = useRouterState({
    select: (s) => (s.matches.at(-1)?.params as { chatId?: string } | undefined)?.chatId ?? null,
  });
  const groupId = useRouterState({
    select: (s) => (s.matches.at(-1)?.params as { groupId?: string } | undefined)?.groupId ?? null,
  });
  return { id, routeBot: botId, routeChat: chatId, groupId };
}
