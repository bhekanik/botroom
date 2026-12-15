import type { ChatRow, Store } from '../../store/index.ts';
import type { VisibleIds } from '../../access/index.ts';

export type SearchInput = {
  q?: unknown;
  kinds?: unknown;
  limit?: unknown;
  bot?: unknown;
  person?: unknown;
  artifact?: unknown;
  from?: unknown;
  to?: unknown;
};
export type SearchFilters = {
  query: string;
  kinds: string[] | null;
  limit: number;
  bot: string | null;
  person: string | null;
  artifact: string | null;
  from: number | null;
  to: number | null;
};
export type SearchResult = {
  kind: string | null;
  botId: string | null;
  chatId: string | null;
  date: string;
  role: 'bot' | 'person' | null;
  snippet: string;
  citation: string;
  anchor: string | null;
  compactionId: string | null;
};
export type SearchHit = { score: number; at: number; runId?: string | null; result: SearchResult };
export type KnowledgeNote = {
  id: string;
  botId: string;
  status?: unknown;
  observed: string;
  revision: unknown;
  sources?: { chatId?: unknown }[] | null;
};
export type SearchDeps = {
  store: Pick<
    Store,
    'db' | 'bot' | 'journalReindex' | 'journalIndexRows' | 'log' | 'tx' | 'thread' | 'deskFor'
  >;
  knowledge: { rebuild(): unknown; records(): Array<{ status?: unknown }> };
  compactions: { coveringRuns(runIds: Array<string | null | undefined>): Map<string, string> };
  privacy: {
    visible(account: string): VisibleIds;
    notePermitted(note: KnowledgeNote, scope: { account: string }): boolean;
  };
  now?: () => number;
};
export type ToolChat = Pick<ChatRow, 'id' | 'botId'>;
export type JournalRowFilters = {
  from?: number | null;
  to?: number | null;
  person?: string | null;
  artifact?: string | null;
  exceptRun?: string | null;
};
export type JournalHitRow = {
  entryId: string;
  chatId: string;
  kind: string;
  runId: string | null;
  createdAt: number;
  authorKind: string;
  payloadJson: string;
  text: string;
  score: number;
};
export type KnowledgeHitRow = {
  id: string;
  botId: string;
  score: number;
  title: string;
  tags: string;
  body: string;
};
export type RecordHitRow = {
  kind: string;
  ref: string;
  botId: string;
  chatId: string | null;
  at: number;
  title: string;
  body: string;
  score: number;
};
export type JournalReadRow = {
  id: string;
  seq: number;
  kind: string;
  createdAt: number;
  payloadJson: string;
};
export type CountRow = { n: number };
export type MessagePayload = { role?: unknown };
export type RecordProjection = {
  tables: string[];
  kinds: string[];
  triggers: Array<{ table: string; key: string; match: string; immutable?: boolean }>;
  filter?: string;
  select: string;
};

export const SEARCH_KINDS = Object.freeze([
  'message',
  'decision',
  'result',
  'work_item',
  'artifact',
  'knowledge',
  'constraint',
  'proposal',
]);
export const SEARCH_LIMITS = Object.freeze({
  query: 500,
  defaultResults: 6,
  maxResults: 20,
  candidates: 20,
  floor: 0.5,
  snippetMin: 300,
  snippetTarget: 600,
  snippetMax: 800,
  toolEntries: 3,
  toolChars: 600,
  readEntries: 20,
  readChars: 8000,
  readEntryChars: 2000,
});
const OPERATORS = new Set(['and', 'or', 'not', 'near']);
const MAX_TERMS = 32;
const DAY_MS = 86_400_000;

export class SearchError extends Error {
  declare code: string;
  constructor(message: string, code = 'invalid_input') {
    super(message);
    this.name = 'SearchError';
    this.code = code;
  }
}

export function buildMatch(query: unknown) {
  const text = String(query ?? '').toLowerCase();
  const clauses: string[] = [],
    terms = new Set<string>();
  const words = (value: string): string[] => value.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const rest = text.replace(/"([^"]*)"/g, (_, phrase: string) => {
    const kept = words(phrase).filter((word) => word.length >= 2);
    if (kept.length > 1) {
      clauses.push(`"${kept.join(' ')}"`);
      kept.forEach((word) => terms.add(word));
    } else if (kept.length === 1) {
      clauses.push(`"${kept[0]}"`);
      terms.add(kept[0]!);
    }
    return ' ';
  });
  for (const word of words(rest)) {
    if (word.length < 2 || OPERATORS.has(word)) continue;
    clauses.push(`"${word}"`);
    terms.add(word);
  }
  const unique = [...new Set(clauses)].slice(0, MAX_TERMS);
  return { match: unique.join(' OR '), terms: [...terms] };
}

export function snippetOf(
  text: unknown,
  terms: readonly string[],
  {
    min = SEARCH_LIMITS.snippetMin,
    target = SEARCH_LIMITS.snippetTarget,
    max = SEARCH_LIMITS.snippetMax,
  }: { min?: number; target?: number; max?: number } = {},
): string {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max && clean.length <= target) return clean;
  const lower = clean.toLowerCase();
  const hits: number[] = [];
  for (const term of terms) {
    let at = lower.indexOf(term);
    while (at !== -1 && hits.length < 500) {
      hits.push(at);
      at = lower.indexOf(term, at + term.length);
    }
  }
  hits.sort((a, b) => a - b);
  let start = 0;
  if (hits.length) {
    let best = -1;
    for (const hit of hits) {
      const from = Math.max(0, hit - Math.floor(target / 4));
      const count = hits.filter((other) => other >= from && other < from + target).length;
      if (count > best) {
        best = count;
        start = from;
      }
    }
  }
  let end = Math.min(clean.length, start + target);
  if (end - start < min) {
    start = Math.max(0, end - min);
    end = Math.min(clean.length, start + min);
  }
  if (start > 0) {
    const space = clean.indexOf(' ', start);
    if (space !== -1 && space < start + 40) start = space + 1;
  }
  if (end < clean.length) {
    const space = clean.lastIndexOf(' ', end);
    if (space > end - 40 && space - start >= min) end = space;
  }
  return `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
}

function when(value: unknown, end = false): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (/^\d{1,16}$/.test(String(value))) return Number(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value));
  const at = Date.parse(date ? `${value}T00:00:00Z` : String(value));
  if (!Number.isFinite(at)) throw new SearchError('Use a date such as 2026-11-12 for from and to.');
  return date && end ? at + DAY_MS - 1 : at;
}

export function parseSearchInput(input: SearchInput = {}): SearchFilters {
  const query = typeof input.q === 'string' ? input.q.trim() : '';
  if (query.length > SEARCH_LIMITS.query)
    throw new SearchError(`Search is at most ${SEARCH_LIMITS.query} characters.`);
  let kinds: string[] | null = null;
  if (input.kinds !== undefined && input.kinds !== null && input.kinds !== '') {
    kinds = (Array.isArray(input.kinds) ? input.kinds : String(input.kinds).split(','))
      .map((value) => String(value).trim())
      .filter(Boolean);
    if (!kinds.length || kinds.some((kind) => !SEARCH_KINDS.includes(kind)))
      throw new SearchError(`kinds is a comma-separated list of: ${SEARCH_KINDS.join(', ')}.`);
  }
  let limit: number = SEARCH_LIMITS.defaultResults;
  if (input.limit !== undefined && input.limit !== null && input.limit !== '') {
    limit = Number(input.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > SEARCH_LIMITS.maxResults)
      throw new SearchError(`limit is a whole number from 1 to ${SEARCH_LIMITS.maxResults}.`);
  }
  const text = (value: unknown, name: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || value.length > 200)
      throw new SearchError(`${name} is a short text.`);
    return value;
  };
  return {
    query,
    kinds,
    limit,
    bot: text(input.bot, 'bot'),
    person: text(input.person, 'person'),
    artifact: text(input.artifact, 'artifact'),
    from: when(input.from),
    to: when(input.to, true),
  };
}
