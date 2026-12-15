import { queryOptions, useQuery } from '@tanstack/react-query';
import type { WebSearch } from '../../../contracts/generated/api-types.generated.ts';
import { readWebSearch, removeSearchKey as removeSearchKeyV1, setSearchKey } from '@/data';

export type WebSearchSettings = WebSearch;
export const webSearchKey = ['web-search'] as const;

export const loadWebSearch = (signal?: AbortSignal) => readWebSearch(signal);
export const webSearchQuery = queryOptions({
  queryKey: webSearchKey,
  queryFn: ({ signal }) => loadWebSearch(signal),
  staleTime: 30_000,
  retry: false,
});
export function useWebSearchSettings() {
  return useQuery(webSearchQuery);
}
export const saveSearchKey = (provider: string, key: string) => setSearchKey({ provider, key });
export const removeSearchKey = (provider: string) => removeSearchKeyV1({ provider });

export function keysLink(url: string): string | null {
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}
