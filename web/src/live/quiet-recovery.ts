import { QueryClient, skipToken, type Query, type QueryFunction } from '@tanstack/react-query';
import { worthRetrying } from '@/data';

const FIRST_MS = 8_000;
const LONGEST_MS = 60_000;

function readAgain(client: QueryClient, query: Query): Promise<unknown> | null {
  const read = query.options.queryFn;
  if (!read || read === skipToken) return null;
  const aside = new QueryClient();
  const queryFn: QueryFunction<unknown> = (context) => read({ ...context, client });
  return aside
    .getQueryCache()
    .build(
      aside,
      {
        ...query.options,
        queryKey: query.queryKey,
        queryFn,
        retry: false,
        networkMode: 'always',
      },
      { ...query.state, fetchStatus: 'idle' },
    )
    .fetch()
    .finally(() => aside.clear());
}

export function recoverQuietly(client: QueryClient): () => void {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  const stillFailed = (query: Query) =>
    query.isActive() && query.state.status === 'error' && worthRetrying(0, query.state.error);

  const wait = (query: Query, delay: number) => {
    if (waiting.has(query.queryHash) || !stillFailed(query)) return;
    waiting.set(
      query.queryHash,
      setTimeout(() => {
        const later = () => {
          waiting.delete(query.queryHash);
          wait(query, Math.min(delay * 2, LONGEST_MS));
        };
        const reading = document.hidden || !stillFailed(query) ? null : readAgain(client, query);
        if (!reading) return later();
        reading.then((data) => {
          waiting.delete(query.queryHash);
          if (stillFailed(query)) client.setQueryData(query.queryKey, data);
        }, later);
      }, delay),
    );
  };
  const unsubscribe = client.getQueryCache().subscribe(({ type, query }) => {
    if (type === 'updated' || type === 'observerAdded') wait(query, FIRST_MS);
  });
  return () => {
    unsubscribe();
    for (const timer of waiting.values()) clearTimeout(timer);
    waiting.clear();
  };
}
