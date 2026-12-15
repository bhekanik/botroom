import { z } from './schema.ts';
import type { SearchEnvelope, SearchEventEnvelope } from '../generated/api-types.generated.ts';

export const SearchKind = z.enum([
  'message',
  'decision',
  'result',
  'work_item',
  'artifact',
  'knowledge',
  'constraint',
  'proposal',
]);
export const SearchResult = z.object({
  kind: SearchKind,
  botId: z.string().nullable(),
  botName: z.string().nullable(),
  chatId: z.string().nullable(),
  date: z.string(),
  role: z.enum(['person', 'bot']).nullable(),
  snippet: z.string(),
  citation: z.string(),
  anchor: z.string().nullable(),
  compactionId: z.string().nullable(),
});
export const SearchResults = z.object({ query: z.string(), results: z.array(SearchResult) });
export const SearchEvent = z
  .object({
    session: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
    event: z.enum(['opened', 'result_opened']),
    kind: SearchKind.optional(),
  })
  .strict();
export const SearchEventReceipt = z.object({ recorded: z.literal(true) });

export function parseSearchResults(input: unknown): SearchEnvelope['data'] {
  const result = SearchResults.safeParse(input);
  if (!result.success) throw new Error('Search did not load. Try again.');
  return result.data;
}

export function parseSearchEventReceipt(input: unknown): SearchEventEnvelope['data'] {
  const result = SearchEventReceipt.safeParse(input);
  if (!result.success) throw new Error('Search event was not confirmed.');
  return result.data;
}
