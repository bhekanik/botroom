import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { panelSnapshot, readLibrary, type Bot, type WorkspaceState } from '@/data';
import type { LibraryList } from '../../../../contracts/generated/client.generated.mjs';
import { prefetchBotPages } from '@/bot-pages';
import { useWorkspace } from '@/workspace-context';

type Row = LibraryList['artifacts'][number];
export function projectRow(row: Row) {
  return {
    ...row,
    url:
      row.kind === 'link' && typeof row.url === 'string' && /^https?:\/\//i.test(row.url)
        ? row.url
        : null,
    source: typeof row.source === 'string' ? row.source : null,
  };
}

export const libraryQuery = (botId: string, liveCount: number) =>
  queryOptions({
    queryKey: ['library', botId, liveCount] as const,
    queryFn: ({ signal }) =>
      readLibrary(botId, signal).then((r) =>
        r.artifacts.map(projectRow).filter((a) => a.kind !== 'link' || a.url),
      ),
    staleTime: 60_000,
    retry: false,
  });

export function libraryCount(state: WorkspaceState, botId: string, chatId: string | null) {
  const inBot = !!chatId && state.chats.some((c) => c.id === chatId && c.botId === botId);
  return inBot ? panelSnapshot(state).artifacts.length : 0;
}

export function useLibraryCount(bot: Bot) {
  const { state, chatId } = useWorkspace();
  return libraryCount(state, bot.id, chatId);
}

export function useLibraryPrefetch(bot: Bot) {
  const client = useQueryClient();
  const liveCount = useLibraryCount(bot);
  return () => {
    void client.prefetchQuery(libraryQuery(bot.id, liveCount));
    prefetchBotPages(client, bot.id);
  };
}
