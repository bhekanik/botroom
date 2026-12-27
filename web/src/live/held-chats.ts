import type { Query, QueryClient } from '@tanstack/react-query';
import { stateKey } from '@/data';
import { fetchState } from './state';

const READS_AT_ONCE = 4;
const MOST_CHATS = 24;
const QUIET_MS = 1000;

const heldChat = (query: Query): string | null => {
  const chatId = query.queryKey[1];
  return typeof chatId === 'string' && query.state.data !== undefined && !query.isActive()
    ? chatId
    : null;
};

async function readHeldChat(client: QueryClient, chatId: string): Promise<void> {
  const query = client.getQueryCache().find({ queryKey: stateKey(chatId), exact: true });
  if (!query || !heldChat(query)) return;
  const read = () =>
    client.prefetchQuery({
      queryKey: stateKey(chatId),
      queryFn: ({ signal }) =>
        fetchState(chatId, signal, client, { streamLive: true, prefetch: true }),
      retry: false,
    });
  if (query.state.fetchStatus === 'fetching') await read();
  if (!heldChat(query)) return;
  await read();
  if (query.state.status === 'error' && heldChat(query))
    query.setState({ status: 'success', error: null, isInvalidated: true });
}

export async function catchUpHeldChats(client: QueryClient, signal?: AbortSignal): Promise<void> {
  const behind = client
    .getQueryCache()
    .findAll({ queryKey: ['state'] })
    .filter((query) => heldChat(query) && query.state.isInvalidated)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .slice(0, MOST_CHATS);
  const reader = async () => {
    for (let query = behind.shift(); query && !signal?.aborted; query = behind.shift()) {
      const chatId = heldChat(query);
      if (chatId && query.state.isInvalidated) await readHeldChat(client, chatId);
    }
  };
  await Promise.all(Array.from({ length: READS_AT_ONCE }, reader));
}

const quiet = new Map<string, ReturnType<typeof setTimeout>>();

export function catchUpWhenQuiet(client: QueryClient, chatId: string): void {
  clearTimeout(quiet.get(chatId));
  quiet.set(
    chatId,
    setTimeout(() => {
      quiet.delete(chatId);
      void readHeldChat(client, chatId);
    }, QUIET_MS),
  );
}
