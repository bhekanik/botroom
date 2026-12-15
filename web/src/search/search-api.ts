import {
  parseSearchResults,
  parseSearchEventReceipt,
  type SearchEnvelope,
} from '../../../contracts/generated/client.generated.mjs';
import { ApiError, getV1, postV1 } from '@/data';

export type SearchResult = SearchEnvelope['data']['results'][number];
export type SearchKind = SearchResult['kind'];
export const SEARCH_KINDS = [
  'message',
  'decision',
  'result',
  'work_item',
  'artifact',
  'knowledge',
  'constraint',
  'proposal',
] as const satisfies readonly SearchKind[];

export type SearchFilters = {
  kinds?: readonly SearchKind[];
  bot?: string;
  person?: string;
  artifact?: string;
  from?: string;
  to?: string;
  limit?: number;
};

export const isRebuilding = (error: Error | null) =>
  error instanceof ApiError && error.status === 503;

export async function searchRecords(
  q: string,
  filters: SearchFilters,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const query = new URLSearchParams({ q });
  if (filters.kinds?.length) query.set('kinds', filters.kinds.join(','));
  for (const key of ['bot', 'person', 'artifact', 'from', 'to'] as const)
    if (filters[key]) query.set(key, filters[key]!);
  if (filters.limit) query.set('limit', String(filters.limit));
  return parseSearchResults(await getV1(`/api/v1/search?${query}`, signal)).results;
}

export const newSearchSession = () => crypto.randomUUID();

export function recordSearchEvent(
  session: string,
  event: 'opened' | 'result_opened',
  kind?: SearchKind,
) {
  void postV1('/api/v1/search/events', { session, event, ...(kind ? { kind } : {}) })
    .then(parseSearchEventReceipt)
    .catch(() => {});
}
