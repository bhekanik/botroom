import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  parsePageList,
  parsePageOne,
  parsePageSettings,
  type PageList,
  type PageChange,
  type PageVisibility,
  type PageKeep,
  type PageFromCard,
  type PageExpiry,
} from '../../../contracts/generated/client.generated.mjs';
import { getV1, postV1 } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { DAYS_CHOICES, pageView, type ExpiryDays, type Page, type Visibility } from './page-model';

export type PagesView = Pick<PageList, 'networkAllowed' | 'expiryDays' | 'pagesHost'> & {
  pages: Page[];
};

const botPagesQuery = (botId: string | null) =>
  queryOptions({
    queryKey: ['pages', 'bot', botId] as const,
    queryFn: ({ signal }): Promise<PagesView> =>
      getV1(`/api/v1/pages?bot=${encodeURIComponent(botId ?? '')}`, signal).then((r) => {
        const view = parsePageList(r);
        return { ...view, pages: view.pages.map(pageView) };
      }),
    staleTime: 30_000,
    retry: false,
  });

export function usePages(botId: string | null) {
  return useQuery({ ...botPagesQuery(botId), enabled: botId !== null });
}

export const prefetchBotPages = (client: QueryClient, botId: string) =>
  void client.prefetchQuery(botPagesQuery(botId));
export const isShown = (page: Page) => page.status !== 'deleted' && page.title !== '';

const change = (path: string, body: PageChange | PageVisibility | PageKeep | PageFromCard) =>
  postV1(path, body).then(parsePageOne);

const refreshPages = (client: QueryClient) => client.invalidateQueries({ queryKey: ['pages'] });

export function usePageActions() {
  const client = useQueryClient();
  const { state } = useWorkspace();
  const context = state.attention?.context ?? '';
  const visibility = useMutation({
    mutationFn: (v: { id: string; visibility: Visibility }) =>
      change(`/api/v1/pages/${encodeURIComponent(v.id)}/visibility`, {
        context,
        visibility: v.visibility,
      } satisfies PageVisibility),
    onSettled: () => refreshPages(client),
  });
  const keep = useMutation({
    mutationFn: (v: { id: string; keep: boolean }) =>
      change(`/api/v1/pages/${encodeURIComponent(v.id)}/keep`, {
        context,
        keep: v.keep,
      } satisfies PageKeep),
    onMutate: async ({ id, keep: next }) => {
      await client.cancelQueries({ queryKey: ['pages'] });
      const before = client.getQueriesData<PagesView>({ queryKey: ['pages', 'bot'] });
      client.setQueriesData<PagesView>(
        { queryKey: ['pages', 'bot'] },
        (view) =>
          view && {
            ...view,
            pages: view.pages.map((p) =>
              p.id === id ? { ...p, keep: next, expiresAt: next ? null : p.expiresAt } : p,
            ),
          },
      );
      return { before };
    },
    onError: (_error, _vars, rollback) => {
      for (const [key, data] of rollback?.before ?? []) client.setQueryData(key, data);
    },
    onSettled: () => refreshPages(client),
  });
  const remove = useMutation({
    mutationFn: (v: { id: string }) =>
      change(`/api/v1/pages/${encodeURIComponent(v.id)}/delete`, { context } satisfies PageChange),
    onSettled: () => refreshPages(client),
  });
  const fromCard = useMutation({
    mutationFn: (v: { chatId: string; callId: string }) =>
      change(`/api/v1/chats/${encodeURIComponent(v.chatId)}/pages`, {
        context,
        callId: v.callId,
      } satisfies PageFromCard),
    onSettled: () => refreshPages(client),
  });
  return {
    setVisibility: (id: string, next: Visibility) =>
      visibility.mutateAsync({ id, visibility: next }),
    setKeep: (id: string, next: boolean) => keep.mutateAsync({ id, keep: next }),
    remove: (id: string) => remove.mutateAsync({ id }),
    makeFromCard: (chatId: string, callId: string) => fromCard.mutateAsync({ chatId, callId }),
    makingFromCard: fromCard.isPending,
  };
}

export const pageExpiryQuery = queryOptions({
  queryKey: ['pages', 'settings'] as const,
  queryFn: ({ signal }) =>
    getV1('/api/v1/page-settings', signal).then((r) => parsePageSettings(r).expiryDays),
  staleTime: 60_000,
  retry: false,
});

export function usePageExpiry() {
  const client = useQueryClient();
  const { state } = useWorkspace();
  const context = state.attention?.context ?? '';
  const query = useQuery(pageExpiryQuery);
  const days: ExpiryDays | null = DAYS_CHOICES.find((d) => Number(d) === query.data) ?? null;
  const save = useMutation({
    mutationFn: (next: ExpiryDays) =>
      postV1('/api/v1/page-settings', {
        context,
        expiryDays: Number(next),
      } satisfies PageExpiry).then(parsePageSettings),
    onSettled: () => client.invalidateQueries({ queryKey: ['pages', 'settings'] }),
  });
  return {
    days,
    loading: query.isPending,
    failed: query.isError || (query.isSuccess && days === null),
    retry: query.refetch,
    fetching: query.isFetching,
    save: (next: ExpiryDays) => save.mutateAsync(next),
    saving: save.variables ?? null,
    pending: save.isPending,
  };
}
