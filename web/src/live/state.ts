import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { withActivityPatches } from './activity-patches';
import { withChatPatches } from './chat-patches';
import { withProgressPatches } from './progress-patches';
import { ApiError, getV1, stateKey, type WorkspaceState } from '@/data';
import {
  mergePage,
  wantsFullSnapshot,
  syncTranscript,
  takeDocs,
  takeFullSnapshot,
  windowOf,
} from '@/transcript';
import { confirmAccount, isRestored, markFetched, markViewed } from './state-cache';
import { accountBase, accountBaseRecord, withAccount } from './chat-scope';
import { takeEarlyRead } from './early-read';
import { useLive } from './live-status';
import { noteRefresh, useRefreshFailure } from './refresh-failures';
import {
  parseState,
  WORKSPACE_ACCOUNT_FIELDS,
} from '../../../contracts/generated/client.generated.mjs';

export { stateKey };

export function fetchState(
  chatId: string | null,
  signal?: AbortSignal,
  client?: QueryClient,
  {
    streamLive = false,
    prefetch = false,
    whole = false,
  }: { streamLive?: boolean; prefetch?: boolean; whole?: boolean } = {},
): Promise<WorkspaceState> {
  const prev =
    chatId && client ? (client.getQueryData<WorkspaceState>(stateKey(chatId))?.view ?? null) : null;
  const forced = !!chatId && wantsFullSnapshot(chatId);
  const skip = !!chatId && !!prev && streamLive && !forced;
  const base = client ? accountBase(client) : undefined;
  const knownChat = !!chatId && !!base?.chats.some((chat) => chat.id === chatId);
  const scoped =
    !whole && !!chatId && !!base && (prefetch || (!forced && streamLive && !prev && knownChat));
  const query = chatId
    ? `?chat=${encodeURIComponent(chatId)}${skip ? '&transcript=none' : ''}${scoped ? '&scope=chat' : ''}`
    : '';
  const path = `/api/v1/workspace${query}`;
  const early = prefetch ? null : takeEarlyRead(path);
  const started = early?.started ?? Date.now();
  const read = early
    ? early.read.then((raw) => {
        signal?.throwIfAborted();
        return raw ?? getV1(path, signal, { prefetch });
      })
    : getV1(path, signal, { prefetch });
  return read.then((raw) => {
    const parsed = parseState(raw);
    const latestBase = scoped && client ? accountBase(client) : undefined;
    const baseReady =
      !!latestBase && (prefetch || latestBase.chats.some((chat) => chat.id === chatId));
    const full = scoped ? (baseReady ? withAccount(parsed, latestBase) : null) : parsed;
    if (!full) return fetchState(chatId, signal, client, { streamLive, prefetch, whole: true });
    const state = withProgressPatches(
      withChatPatches(withActivityPatches(full, started)),
      chatId,
      started,
      !scoped,
    );
    markFetched(chatId);
    if (client) confirmAccount(client, chatId, state.attention?.context);
    if (forced && chatId) takeFullSnapshot(chatId);
    if (!chatId || !client) return state;
    const current = client.getQueryData<WorkspaceState>(stateKey(chatId))?.view ?? null;
    if (skip) {
      void syncTranscript(client, chatId, { immediate: true });
      return { ...state, view: current ?? prev };
    }
    if (!current || !state.view) return state;
    const docs = takeDocs(chatId, started);
    if (forced) return state;
    if (windowOf(current).hasLater)
      return {
        ...state,
        view: {
          ...state.view,
          entries: current.entries,
          window: current.window,
          docs: docs ? state.view.docs : current.docs,
          receipts: current.receipts,
        },
      };
    const merged = mergePage(
      current,
      { entries: state.view.entries, window: windowOf(state.view), docs: state.view.docs },
      docs,
    );
    return {
      ...state,
      view: {
        ...state.view,
        entries: merged.entries,
        window: merged.window,
        docs: merged.docs,
        receipts: merged.receipts,
      },
    };
  });
}

const emptyChatScope = parseState({ work: [], trust: null });

export function withoutChatScope(state: WorkspaceState): WorkspaceState {
  return {
    ...emptyChatScope,
    ...Object.fromEntries(
      WORKSPACE_ACCOUNT_FIELDS.filter((field) => field in state).map((field) => [
        field,
        state[field],
      ]),
    ),
    attention: state.attention ? { ...state.attention, received: [], unread: [] } : null,
  };
}

function latestState(client: QueryClient): WorkspaceState | undefined {
  let latest: { at: number; data: WorkspaceState } | undefined;
  for (const query of client.getQueryCache().findAll({ queryKey: ['state'] })) {
    const data = client.getQueryData<WorkspaceState>(query.queryKey);
    if (data && (!latest || query.state.dataUpdatedAt > latest.at))
      latest = { at: query.state.dataUpdatedAt, data };
  }
  return latest?.data;
}

const LIVE_FRESH_MS = 15_000;
const CATCH_UP_MS = 10_000;

function freshAccountBase(
  client: QueryClient,
  chatId: string | null,
  current: WorkspaceState | undefined,
  dataUpdatedAt: number,
  isPlaceholder: boolean,
): WorkspaceState | undefined {
  if (!chatId || !current || isPlaceholder) return undefined;
  const heldState = client.getQueryState(stateKey(chatId));
  const base = accountBaseRecord(client);
  if (!base) return undefined;
  if (!heldState?.isInvalidated && base.at <= dataUpdatedAt) return undefined;
  return base.data;
}

export function useWorkspaceState(
  chatId: string | null,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const { status } = useLive();
  const client = useQueryClient();
  useEffect(() => markViewed(chatId), [chatId]);
  const behind = useRefreshFailure(chatId);
  const query = useQuery({
    queryKey: stateKey(chatId),
    queryFn: async ({ signal }) => {
      try {
        const state = await fetchState(chatId, signal, client, { streamLive: status === 'live' });
        noteRefresh(chatId, null);
        return state;
      } catch (error) {
        noteRefresh(chatId, error);
        throw error;
      }
    },
    refetchInterval: behind && status === 'live' && !chatUnavailable(behind) ? CATCH_UP_MS : false,
    notifyOnChangeProps: isRestored(chatId) ? 'all' : undefined,
    retry: false,
    staleTime: status === 'live' ? LIVE_FRESH_MS : 0,
    enabled,
    placeholderData: (previous) => {
      const base = previous ?? latestState(client);
      return base ? withoutChatScope(base) : undefined;
    },
  });
  const base = freshAccountBase(
    client,
    chatId,
    query.data,
    query.dataUpdatedAt,
    query.isPlaceholderData,
  );
  const data = useMemo(
    () => (query.data && base ? (withAccount(query.data, base) ?? query.data) : query.data),
    [query.data, base],
  );
  return {
    data,
    isPlaceholderData: query.isPlaceholderData,
    refetch: query.refetch,
    error: query.error ?? behind,
  };
}

export function useWarmConversation() {
  const { status } = useLive();
  const client = useQueryClient();
  return (chatId: string): Promise<void> => {
    const held = client.getQueryState(stateKey(chatId));
    if (
      status !== 'live' ||
      held?.fetchStatus === 'fetching' ||
      (held?.data !== undefined && !held.isInvalidated)
    )
      return Promise.resolve();
    return client.prefetchQuery({
      queryKey: stateKey(chatId),
      queryFn: ({ signal }) =>
        fetchState(chatId, signal, client, { streamLive: true, prefetch: true }),
      retry: false,
    });
  };
}

export function chatUnavailable(error: Error | null): boolean {
  return (
    error instanceof ApiError &&
    !error.network &&
    (error.status === 400 || error.status === 404) &&
    error.message === 'Chat not found.'
  );
}

export async function refreshState(client: QueryClient, chatId?: string) {
  if (chatId === undefined) return client.invalidateQueries({ queryKey: ['state'] });
  const queryKey = stateKey(chatId);
  await client.invalidateQueries({ queryKey: ['state'], refetchType: 'none' });
  await client.refetchQueries({ queryKey, exact: true }, { throwOnError: true });
  if (client.getQueryState(queryKey)?.isInvalidated !== false)
    throw new Error('The workspace did not reload.');
}
