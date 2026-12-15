import type { Query, QueryClient } from '@tanstack/react-query';
import type { WorkspaceState } from '@/data';

const CURSOR = /^\d{1,16}$/;
const cursorOf = (value: unknown): number | null =>
  typeof value === 'string' && CURSOR.test(value) ? Number(value) : null;

async function streamCursor(signal: AbortSignal): Promise<number | null> {
  try {
    const response = await fetch('/api/v1/capabilities', { method: 'GET', signal });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const meta = (body as { meta?: { cursor?: unknown } } | null)?.meta;
    return cursorOf(meta?.cursor);
  } catch {
    return null;
  }
}

function settled(client: QueryClient, query: Query): Promise<void> {
  if (query.state.fetchStatus !== 'fetching') return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.query !== query) return;
      if (event.type !== 'removed' && query.state.fetchStatus === 'fetching') return;
      unsubscribe();
      resolve();
    });
  });
}

export async function refreshAfterFirstOpen(
  client: QueryClient,
  signal: AbortSignal,
): Promise<void> {
  const states = client.getQueryCache().findAll({ queryKey: ['state'] });
  const others = client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'state' });
  const cursor = await streamCursor(signal);
  await Promise.all([
    others,
    ...states.map(async (query) => {
      await settled(client, query);
      if (signal.aborted || !client.getQueryCache().get(query.queryHash)) return;
      const read = cursorOf(client.getQueryData<WorkspaceState>(query.queryKey)?.activityCursor);
      if (cursor !== null && read !== null && read >= cursor && !query.state.isInvalidated) return;
      await client.invalidateQueries({ queryKey: query.queryKey, exact: true });
    }),
  ]);
}
