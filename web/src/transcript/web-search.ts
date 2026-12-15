import { z } from '@/lib/zod-config';
import type { StepState } from './work';

const text = z.string().max(2048);
const SearchSource = z.object({
  id: z.string().regex(/^S\d{1,4}$/),
  title: z.string().max(200),
  url: z.string().max(2048),
  domain: z.string().max(253),
  published: z.string().max(10).nullable().optional().catch(null),
});
const SearchOutput = z.object({
  status: z.enum([
    'ok',
    'no_results',
    'no_key',
    'unavailable',
    'over_cap',
    'provider_error',
    'refused',
  ]),
  query: z.string().max(400).catch(''),
  cached: z.boolean().optional().catch(undefined),
  resumable: z.boolean().optional().catch(undefined),
  reason: z.string().max(40).optional().catch(undefined),
  limit: z.number().int().positive().optional().catch(undefined),
  message: text.optional().catch(undefined),
  results: z.array(z.unknown()).max(20).optional().catch(undefined),
});

export type SearchSourceRow = {
  id: string;
  title: string;
  url: string;
  domain: string;
  published: string | null;
};
export type SearchView = {
  status: z.output<typeof SearchOutput>['status'];
  query: string;
  cached: boolean;
  resumable?: boolean;
  reason: string | null;
  limit: number | null;
  message: string | null;
  sources: SearchSourceRow[];
};

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseSearch(output: string): SearchView | null {
  if (!output) return null;
  const head = output.split('\n', 1)[0]!;
  let raw: unknown;
  try {
    raw = JSON.parse(head);
  } catch {
    return null;
  }
  const parsed = SearchOutput.safeParse(raw);
  if (!parsed.success) return null;
  const sources: SearchSourceRow[] = [];
  for (const item of parsed.data.results ?? []) {
    const source = SearchSource.safeParse(item);
    const url = source.success ? safeUrl(source.data.url) : null;
    if (source.success && url)
      sources.push({
        id: source.data.id,
        title: source.data.title || source.data.domain,
        url,
        domain: source.data.domain,
        published: source.data.published ?? null,
      });
  }
  const {
    status,
    query,
    cached = false,
    resumable,
    reason = null,
    limit = null,
    message = null,
  } = parsed.data;
  const view: SearchView = { status, query, cached, reason, limit, message, sources };
  if (resumable !== undefined) view.resumable = resumable;
  return view;
}

const quoted = (query: string) => `“${query.length > 80 ? `${query.slice(0, 79)}…` : query}”`;
function queryOf(args: unknown): string {
  const value =
    args && typeof args === 'object' && Object.hasOwn(args, 'query')
      ? (args as { query?: unknown }).query
      : null;
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function searchLabel(args: unknown, view: SearchView | null, running: boolean): string {
  const query = view?.query || queryOf(args);
  const what = query ? ` for ${quoted(query)}` : '';
  if (running) return `Searching the web${what}`;
  if (!view) return `Couldn’t search the web${what}`;
  if (view.status === 'over_cap') {
    if (view.reason === 'budget') return 'Didn’t search: this month’s web search budget is used';
    if (view.reason === 'overall') return 'Didn’t search: over your overall monthly limit';
    const n =
      view.limit === null
        ? null
        : `${view.limit} ${view.limit === 1 ? 'search is' : 'searches is'}`;
    return view.reason === 'request'
      ? n
        ? `Didn’t search: ${n} the limit for this request`
        : 'Didn’t search: the search limit for this request is reached'
      : n
        ? `Didn’t search: ${n} the limit for one reply`
        : 'Didn’t search: the search limit for one reply is reached';
  }
  if (
    view.status === 'no_key' ||
    view.status === 'unavailable' ||
    view.status === 'provider_error' ||
    view.status === 'refused'
  )
    return `Couldn’t search the web${what}`;
  return `Searched the web${what}`;
}

export function searchChip(view: SearchView | null): {
  chip: string | null;
  state: StepState | null;
} {
  if (!view) return { chip: null, state: null };
  switch (view.status) {
    case 'ok':
      return {
        chip: `${view.sources.length} ${view.sources.length === 1 ? 'result' : 'results'}${view.cached ? ' · from a recent search' : ''}`,
        state: 'Done',
      };
    case 'no_results':
      return { chip: 'No results', state: 'Done' };
    case 'no_key':
      return { chip: 'Setup needed', state: 'Unsupported / setup needed' };
    case 'unavailable':
      return { chip: 'Not available on your account', state: 'Unsupported / setup needed' };
    case 'over_cap':
      return { chip: null, state: 'Cancelled' };
    case 'provider_error':
      return { chip: 'Search didn’t answer', state: 'Failed / inspect' };
    case 'refused':
      return { chip: 'Not searched', state: 'Failed / inspect' };
  }
}

export function runSources(views: readonly (SearchView | null)[]): SearchSourceRow[] {
  const byUrl = new Map<string, SearchSourceRow>();
  for (const view of views)
    for (const source of view?.sources ?? [])
      if (!byUrl.has(source.url)) byUrl.set(source.url, source);
  const order = (id: string) => Number(id.slice(1));
  return [...byUrl.values()].sort((a, b) => order(a.id) - order(b.id));
}
