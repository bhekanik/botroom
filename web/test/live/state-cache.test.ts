import 'fake-indexeddb/auto';
import { QueryClient, dehydrate } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

type CacheModule = typeof import('@/live/state-cache');

async function freshTab(): Promise<CacheModule> {
  vi.resetModules();
  return import('@/live/state-cache');
}

function savedClient(chatId: string | null): PersistedClient {
  const client = new QueryClient();
  client.setQueryData(['state', chatId], { view: null });
  return { timestamp: Date.now(), buster: 'test', clientState: dehydrate(client) };
}

const realTick = () => new Promise((resolve) => setImmediate(resolve));
async function settle() {
  await vi.advanceTimersByTimeAsync(5_000);
  for (let i = 0; i < 20; i++) await realTick();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(async () => {
  vi.useRealTimers();
  await (await freshTab()).stateCachePersister.removeClient();
});

test('the cache keeps the account view and only the most recently read chats under seven days old', async () => {
  const { keepRecent, STATE_CACHE_MAX_AGE_MS } = await freshTab();
  const now = 10 * STATE_CACHE_MAX_AGE_MS;
  const client = new QueryClient();
  client.setQueryData(['state', null], {}, { updatedAt: now - 1 });
  client.setQueryData(['state', 'old'], {}, { updatedAt: now - STATE_CACHE_MAX_AGE_MS - 1 });
  for (const at of [5, 9, 2, 7])
    client.setQueryData(['state', `chat-${at}`], {}, { updatedAt: now - at });

  const kept = keepRecent(dehydrate(client).queries, 2, now);

  expect(kept.map((query) => query.queryKey[1]).sort()).toEqual([null, 'chat-2', 'chat-5'].sort());
});

test('a chat a background read refreshed does not push out the chat the person viewed last', async () => {
  const { keepRecent, markViewed } = await freshTab();
  const now = 1_000_000;
  const client = new QueryClient();
  for (const [id, age] of [
    ['viewed-last', 500],
    ['viewed-first', 1],
  ] as const) {
    client.setQueryData(['state', id], {}, { updatedAt: now - age });
  }
  for (const id of ['viewed-last', 'viewed-first', 'viewed-last']) markViewed(id);

  const kept = keepRecent(dehydrate(client).queries, 1, now);

  expect(kept.map((query) => query.queryKey[1])).toEqual(['viewed-last']);
});

test('only a successful, current read of a chat the person opened is cached', async () => {
  const { shouldCacheQuery, markViewed } = await freshTab();
  const client = new QueryClient();
  client.setQueryData(['state', 'read'], {});
  client.setQueryData(['state', 'warmed'], {});
  markViewed('read');
  markViewed('stale');
  client.setQueryData(['state', 'stale'], {});
  client.setQueryData(['settings', 'connection'], {});
  client.getQueryCache().build(client, { queryKey: ['state', 'pending'] });
  await client.invalidateQueries({ queryKey: ['state', 'stale'], refetchType: 'none' });
  const cached = (key: unknown[]) =>
    shouldCacheQuery(client.getQueryCache().find({ queryKey: key })!);

  expect(cached(['state', 'read'])).toBe(true);
  expect(cached(['state', 'warmed'])).toBe(false);
  expect(cached(['state', 'stale'])).toBe(false);
  expect(cached(['state', 'pending'])).toBe(false);
  expect(cached(['settings', 'connection'])).toBe(false);
});

test('a restored view counts as restored until its first fetch, and a restored chat asks for a full snapshot', async () => {
  const { afterStateRestore, isRestored, markFetched } = await freshTab();
  const { takeFullSnapshot } = await import('@/transcript');
  const client = new QueryClient();
  client.setQueryData(['state', null], { view: null });
  client.setQueryData(['state', 'chat-1'], { view: null });

  afterStateRestore(client);

  expect(isRestored(null)).toBe(true);
  expect(isRestored('chat-1')).toBe(true);
  expect(takeFullSnapshot('chat-1')).toBe(true);
  expect(client.getQueryState(['state', null])?.isInvalidated).toBe(true);
  markFetched('chat-1');
  expect(isRestored('chat-1')).toBe(false);
});

test('a save another tab queued before a sign-out never lands, and that tab saves nothing after it', async () => {
  const other = await freshTab();
  other.stateCachePersister.persistClient(savedClient('account-a-chat'));
  const signingOut = await freshTab();

  await signingOut.stateCachePersister.removeClient();
  await settle();
  other.stateCachePersister.persistClient(savedClient('account-a-later'));
  await settle();

  expect(await (await freshTab()).stateCachePersister.restoreClient()).toBeUndefined();
});

test('the tab that makes a session call keeps saving under the new counter', async () => {
  const tab = await freshTab();
  const { accountChanged } = await import('@/data');
  accountChanged();
  tab.stateCachePersister.persistClient(savedClient('after-sign-in'));
  await settle();

  const restored = await (await freshTab()).stateCachePersister.restoreClient();

  expect(restored?.clientState.queries.map((query) => query.queryKey[1])).toEqual([
    'after-sign-in',
  ]);
});

test('a tab that saw another tab sign out never saves the old account back', async () => {
  const other = await freshTab();
  const stop = other.followSignOutElsewhere(new QueryClient());
  other.stateCachePersister.persistClient(savedClient('account-a-chat'));
  const signingOut = await freshTab();

  await signingOut.stateCachePersister.removeClient();
  dispatchEvent(
    new StorageEvent('storage', {
      key: 'botroom-cache-epoch',
      newValue: localStorage.getItem('botroom-cache-epoch'),
    }),
  );
  await settle();
  other.stateCachePersister.persistClient(savedClient('account-a-later'));
  await settle();
  stop();

  expect(await (await freshTab()).stateCachePersister.restoreClient()).toBeUndefined();
});

test('a restore that a sign-out in another tab overtakes gives nothing back', async () => {
  const tab = await freshTab();
  tab.stateCachePersister.persistClient(savedClient('account-a-chat'));
  await settle();
  const opening = await freshTab();
  const signingOut = await freshTab();

  const restoring = opening.stateCachePersister.restoreClient();
  await signingOut.stateCachePersister.removeClient();

  expect(await restoring).toBeUndefined();
});

test('a save in the signed-in tab restores in the next tab, without pending edits', async () => {
  const tab = await freshTab();
  const saved = savedClient('chat-1');
  const client = new QueryClient();
  client.getMutationCache().build(client, { mutationKey: ['keep'] });
  saved.clientState.mutations = dehydrate(client, {
    shouldDehydrateMutation: () => true,
  }).mutations;

  tab.stateCachePersister.persistClient(saved);
  await settle();
  const restored = await (await freshTab()).stateCachePersister.restoreClient();

  expect(restored?.clientState.queries.map((query) => query.queryKey)).toEqual([
    ['state', 'chat-1'],
  ]);
  expect(restored?.clientState.mutations).toEqual([]);
});

test('a first read for another account drops what was restored for the last one', async () => {
  const { afterStateRestore, confirmAccount, isRestored } = await freshTab();
  const client = new QueryClient();
  client.setQueryData(['state', null], { attention: { context: 'owner' } });
  client.setQueryData(['state', 'owner-chat'], { attention: { context: 'owner' } });
  afterStateRestore(client);

  confirmAccount(client, null, 'naledi');

  expect(client.getQueryData(['state', 'owner-chat'])).toBeUndefined();
  expect(isRestored('owner-chat')).toBe(false);
  expect(client.getQueryData(['state', null])).toBeDefined();
});

test('a sign-out in another tab clears the workspace reads this tab holds', async () => {
  const { followSignOutElsewhere } = await freshTab();
  const client = new QueryClient();
  client.setQueryData(['state', 'chat-1'], { view: null });
  client.setQueryData(['access'], { user: null });
  const stop = followSignOutElsewhere(client);

  dispatchEvent(new StorageEvent('storage', { key: 'botroom-cache-epoch', newValue: '2' }));
  stop();

  expect(client.getQueryData(['state', 'chat-1'])).toBeUndefined();
  expect(client.getQueryData(['access'])).toEqual({ user: null });
});

test('saves in a burst write once, and the last one wins', async () => {
  const tab = await freshTab();
  tab.stateCachePersister.persistClient(savedClient('first'));
  tab.stateCachePersister.persistClient(savedClient('second'));
  await settle();

  const restored = await (await freshTab()).stateCachePersister.restoreClient();

  expect(restored?.clientState.queries.map((query) => query.queryKey[1])).toEqual(['second']);
});

test('forgetting the cache drops every workspace read and keeps other queries', async () => {
  const { forgetStateCache } = await freshTab();
  const client = new QueryClient();
  client.setQueryData(['state', null], { view: null });
  client.setQueryData(['state', 'chat-1'], { view: null });
  client.setQueryData(['access'], { user: null });

  await forgetStateCache(client);

  expect(client.getQueryCache().findAll({ queryKey: ['state'] })).toHaveLength(0);
  expect(client.getQueryData(['access'])).toEqual({ user: null });
});
