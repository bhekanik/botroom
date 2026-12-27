import { createStore, del, get, set, type UseStore } from 'idb-keyval';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import type { Query, QueryClient } from '@tanstack/react-query';
import { needFullSnapshot } from '@/transcript';
import { ACCOUNT_EPOCH_KEY, accountChanged, onAccountChanged, type WorkspaceState } from '@/data';
import { dropEarlyRead } from './early-read';

const KEY = 'workspace';
const KEEP_CHATS = 6;
export const STATE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const STATE_GC_MS = 60 * 60 * 1000;
export const STATE_CACHE_BUSTER: string = import.meta.env.VITE_CONTRACT_VERSION ?? 'dev';
const EPOCH_KEY = ACCOUNT_EPOCH_KEY;

type Stored = { epoch: string; client: PersistedClient };

type Dehydrated = PersistedClient['clientState']['queries'][number];

let db: UseStore | null | undefined;
function storeOf(): UseStore | null {
  if (db !== undefined) return db;
  try {
    db = 'indexedDB' in globalThis ? createStore('botroom-cache', 'queries') : null;
  } catch {
    db = null;
  }
  return db;
}

const isState = (key: readonly unknown[]) => key[0] === 'state';

const viewed = new Set<string>();

export function markViewed(chatId: string | null) {
  if (!chatId) return;
  viewed.delete(chatId);
  viewed.add(chatId);
}

export function shouldCacheQuery(query: Pick<Query, 'queryKey' | 'state'>): boolean {
  const chatId = query.queryKey[1];
  return (
    isState(query.queryKey) &&
    (chatId === null || (typeof chatId === 'string' && viewed.has(chatId))) &&
    query.state.status === 'success' &&
    !query.state.isInvalidated
  );
}

export function keepRecent(
  queries: Dehydrated[],
  keep = KEEP_CHATS,
  now = Date.now(),
): Dehydrated[] {
  const current = queries.filter(
    (query) => now - query.state.dataUpdatedAt < STATE_CACHE_MAX_AGE_MS,
  );
  const order = [...viewed];
  const lastViewed = (query: Dehydrated) => order.indexOf(query.queryKey[1] as string);
  const chats = current
    .filter((query) => isState(query.queryKey) && query.queryKey[1] !== null)
    .sort((a, b) => lastViewed(b) - lastViewed(a) || b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .slice(0, keep);
  const kept = new Set(chats);
  return current.filter(
    (query) => kept.has(query) || (isState(query.queryKey) && query.queryKey[1] === null),
  );
}

const whenIdle = (run: () => void) => {
  if ('requestIdleCallback' in globalThis) requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 0);
};

function readEpoch(): string | null {
  try {
    return localStorage.getItem(EPOCH_KEY) ?? '0';
  } catch {
    return null;
  }
}

let epoch = readEpoch();

export const PERSIST_EVERY_MS = 3000;
let pending: PersistedClient | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function writePending() {
  persistTimer = null;
  const client = pending;
  pending = null;
  const store = storeOf();
  const at = epoch;
  if (!client || !store || at === null || readEpoch() !== at) return;
  const stored: Stored = {
    epoch: at,
    client: {
      ...client,
      clientState: { mutations: [], queries: keepRecent(client.clientState.queries) },
    },
  };
  whenIdle(() => {
    if (epoch !== at || readEpoch() !== at) return;
    set(KEY, stored, store).catch(() => {});
  });
}

export const stateCachePersister: Persister = {
  persistClient(client) {
    pending = client;
    persistTimer ??= setTimeout(writePending, PERSIST_EVERY_MS);
  },
  async restoreClient() {
    const store = storeOf();
    const at = readEpoch();
    if (!store || at === null) return undefined;
    try {
      const stored = await get<Stored>(KEY, store);
      if (!stored) return undefined;
      if (stored.epoch !== at || readEpoch() !== at) {
        if (stored.epoch !== readEpoch()) await del(KEY, store);
        return undefined;
      }
      const { clientState } = stored.client;
      return {
        ...stored.client,
        clientState: { ...clientState, queries: keepRecent(clientState.queries) },
      };
    } catch {
      return undefined;
    }
  },
  async removeClient() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    pending = null;
    markAccountChanged();
    const store = storeOf();
    if (!store) return;
    try {
      await del(KEY, store);
    } catch {}
  },
};

const restored = new Set<string | null>();
let restoredAccount: string | null = null;

export function afterStateRestore(client: QueryClient) {
  for (const query of client.getQueryCache().findAll({ queryKey: ['state'] })) {
    const chatId = query.queryKey[1];
    restoredAccount ??=
      client.getQueryData<WorkspaceState>(query.queryKey)?.attention?.context ?? null;
    if (chatId === null) restored.add(null);
    if (typeof chatId !== 'string') continue;
    restored.add(chatId);
    viewed.add(chatId);
    needFullSnapshot(chatId);
  }
  void client.invalidateQueries({ queryKey: ['state'] });
}

export function markFetched(chatId: string | null) {
  restored.delete(chatId);
}

export function confirmAccount(
  client: QueryClient,
  chatId: string | null,
  account: string | null | undefined,
) {
  if (!restoredAccount || !account) return;
  const other = restoredAccount !== account;
  restoredAccount = null;
  if (!other) return;
  restored.clear();
  client.removeQueries({ queryKey: ['state'], predicate: (query) => query.queryKey[1] !== chatId });
  void stateCachePersister.removeClient();
}

export function isRestored(chatId: string | null): boolean {
  return restored.has(chatId);
}

export function followSignOutElsewhere(client: QueryClient): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== EPOCH_KEY) return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    pending = null;
    dropEarlyRead();
    restored.clear();
    void client.resetQueries({ queryKey: ['state'] });
  };
  addEventListener('storage', onStorage);
  return () => removeEventListener('storage', onStorage);
}

onAccountChanged((next) => {
  epoch = next;
});

export function markAccountChanged() {
  accountChanged();
}

export async function forgetStateCache(client: QueryClient) {
  dropEarlyRead();
  restored.clear();
  restoredAccount = null;
  client.removeQueries({ queryKey: ['state'] });
  await stateCachePersister.removeClient();
}
