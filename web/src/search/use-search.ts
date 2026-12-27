import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { isRebuilding, searchRecords, type SearchFilters } from './search-api';
import { searchTerms } from './match';

export function useDebounced<T>(value: T, ms: number, leadingFrom?: (held: T) => boolean): T {
  const [held, setHeld] = useState(value);
  const leading = held !== value && !!leadingFrom?.(held);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(value), leading ? 0 : ms);
    return () => clearTimeout(timer);
  }, [value, ms, leading]);
  return leading ? value : held;
}

const idle = (query: string) => searchTerms(query).length === 0;

const REBUILD_RETRY_MS = 3000;
const SETTLE_MS = 70;

export function useSearchResults(typed: string, filters: SearchFilters) {
  const query = useDebounced(typed.trim(), SETTLE_MS, idle);
  const enabled = searchTerms(query).length > 0;
  const terms = searchTerms(typed);
  const active = terms.length > 0;
  const key = JSON.stringify(filters);
  const result = useQuery({
    queryKey: ['search', query, key],
    queryFn: ({ signal }) => searchRecords(query, filters, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    retry: false,
    refetchInterval: (current) => (isRebuilding(current.state.error) ? REBUILD_RETRY_MS : false),
  });
  return {
    query,
    terms,
    active,
    results: active ? (result.data ?? null) : null,
    waiting:
      active &&
      (query !== typed.trim() || result.isPlaceholderData || result.isLoading) &&
      !result.isError,
    rebuilding: active && isRebuilding(result.error),
    failed: active && result.isError && !isRebuilding(result.error),
    retry: () => void result.refetch(),
  };
}
