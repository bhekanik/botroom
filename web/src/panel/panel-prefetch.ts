import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readUsage, stateKey, usageKey, type WorkspaceState } from '@/data';
import { prefetchBotPages } from '@/bot-pages';
import { libraryCount, libraryQuery } from './library/library-query';
import { skillsQuery } from './details/skills-query';

const PANEL_FRESH_MS = 60_000;

export const usageQuery = queryOptions({
  queryKey: usageKey(null),
  queryFn: ({ signal }) => readUsage(null, signal),
  staleTime: PANEL_FRESH_MS,
  retry: false,
});

export const panelSkillsQuery = (botId: string, chatId: string | null) => ({
  ...skillsQuery(botId, chatId),
  staleTime: PANEL_FRESH_MS,
});

export function prefetchPanel(client: QueryClient, botId: string, chatId: string | null) {
  void client.prefetchQuery(usageQuery);
  const state = client.getQueryData<WorkspaceState>(stateKey(chatId));
  if (state) {
    void client.prefetchQuery(libraryQuery(botId, libraryCount(state, botId, chatId)));
    prefetchBotPages(client, botId);
  }
  return client.prefetchQuery(panelSkillsQuery(botId, chatId));
}
