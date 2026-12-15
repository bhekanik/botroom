import { z } from '@/lib/zod-config';
import { KIND_FILTERS } from './kinds';
import type { SearchFilters, SearchResult } from './search-api';

export const WHEN_KEYS = ['7d', '30d', '1y'] as const;
export type When = (typeof WHEN_KEYS)[number];
export const WHEN = { '7d': 'Past week', '30d': 'Past month', '1y': 'Past year' } satisfies Record<
  When,
  string
>;
export const GROUP_BY = ['bot', 'kind', 'date'] as const;
export type GroupBy = (typeof GROUP_BY)[number];

const id = z.string().max(200).optional().catch(undefined);
export const searchPageParams = z.object({
  q: z.string().max(500).optional().catch(undefined),
  kind: z.string().max(100).optional().catch(undefined),
  bot: id,
  person: id,
  artifact: id,
  when: z.enum(WHEN_KEYS).optional().catch(undefined),
  by: z.enum(GROUP_BY).optional().catch(undefined),
});
export type SearchPageParams = z.infer<typeof searchPageParams>;

const DAY_MS = 86_400_000;
const DAYS = { '7d': 7, '30d': 30, '1y': 365 } satisfies Record<When, number>;

export function filtersOf(params: SearchPageParams, now = Date.now(), limit = 20): SearchFilters {
  const ids = new Set((params.kind ?? '').split(',').filter(Boolean));
  const kinds = KIND_FILTERS.filter((filter) => ids.has(filter.id)).flatMap(
    (filter) => filter.kinds,
  );
  return {
    limit,
    ...(kinds.length ? { kinds } : {}),
    ...(params.bot ? { bot: params.bot } : {}),
    ...(params.person ? { person: params.person } : {}),
    ...(params.artifact ? { artifact: params.artifact } : {}),
    ...(params.when
      ? { from: new Date(now - DAYS[params.when] * DAY_MS).toISOString().slice(0, 10) }
      : {}),
  };
}

export type Group = { key: string; label: string; botId: string | null; results: SearchResult[] };

export function groupResults(results: readonly SearchResult[], by: GroupBy, zone: string): Group[] {
  const groups = new Map<string, Group>();
  const sorted =
    by === 'date' ? [...results].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)) : results;
  for (const result of sorted) {
    const [key, label, botId]: [string, string, string | null] =
      by === 'bot'
        ? [result.botId ?? '', result.botName ?? 'No bot', result.botId]
        : by === 'kind'
          ? [
              kindGroup(result.kind),
              KIND_FILTERS.find((filter) => filter.kinds.includes(result.kind))?.label ??
                result.kind,
              null,
            ]
          : monthOf(result.date, zone);
    const group = groups.get(key) ?? { key, label, botId, results: [] };
    group.results.push(result);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const kindGroup = (kind: SearchResult['kind']) =>
  KIND_FILTERS.find((filter) => filter.kinds.includes(kind))?.id ?? kind;
function monthOf(iso: string, zone: string): [string, string, null] {
  const label = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  }).format(Date.parse(iso));
  return [label, label, null];
}
