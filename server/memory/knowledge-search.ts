import type { DatabaseSync } from 'node:sqlite';
import type { Knowledge } from './knowledge.ts';

import type { NoteReader, NoteView } from './knowledge-types.ts';

import { text } from './knowledge-content.ts';

export const KNOWLEDGE_STOPWORDS = new Set([
  'a',
  'about',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'being',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'get',
  'got',
  'had',
  'has',
  'have',
  'he',
  'her',
  'here',
  'him',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'll',
  'm',
  'me',
  'my',
  'near',
  'no',
  'not',
  'of',
  'on',
  'or',
  'our',
  'out',
  're',
  's',
  'she',
  'should',
  'so',
  'some',
  't',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'to',
  'too',
  'up',
  'us',
  've',
  'very',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

type Searched = Pick<Knowledge, 'store' | 'notes' | 'eligible' | 'visible' | 'db'>;
type SearchOptions = { limit?: number; scope?: NoteReader };

export function searchTerms(query: string): { terms: string[]; significant: string[] } {
  const terms = query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  return {
    terms,
    significant: [
      ...new Set(terms.filter((term) => term.length >= 2 && !KNOWLEDGE_STOPWORDS.has(term))),
    ],
  };
}

export function ftsScores(db: DatabaseSync, terms: readonly string[]): Map<string, number> {
  if (!terms.length) return new Map();
  const match = terms
    .slice(0, 32)
    .map((term) => `"${term}"`)
    .join(' OR ');
  const rows = db
    .prepare(
      'SELECT id, -bm25(knowledge_fts, 0, 0, 8.0, 4.0, 1.0) AS score FROM knowledge_fts WHERE knowledge_fts MATCH ?',
    )
    .all(match) as { id: string; score: number }[];
  return new Map(rows.map((row) => [row.id, Math.max(0.0001, row.score)]));
}

export function knowledgeSearch(
  knowledge: Searched,
  botId: string,
  query = '',
  options: SearchOptions = {},
): NoteView[] {
  return structuredClone(rankedViews(knowledge, botId, query, options));
}

function rankedViews(
  knowledge: Searched,
  botId: string,
  query: string,
  { limit = 12, scope }: SearchOptions,
): NoteView[] {
  knowledge.store.bot(botId);
  if (typeof query !== 'string' || query.length > 4000) throw new Error('Invalid knowledge query.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30)
    throw new Error('Invalid knowledge result limit.');
  const all = knowledge.notes();
  const views = all
    .filter((n) => knowledge.eligible(botId, n, scope))
    .map((n) => knowledge.visible(botId, n, all, scope));
  const rawWords = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!rawWords.length)
    return views.sort((a, b) => b.observed.localeCompare(a.observed)).slice(0, limit);
  const { terms, significant } = searchTerms(query);
  const scores = ftsScores(
    knowledge.db,
    significant.length ? significant : [...new Set(terms.filter((term) => term.length >= 2))],
  );
  const metaWords = rawWords.filter((word) => word.length >= 2 && !KNOWLEDGE_STOPWORDS.has(word));
  const metaTerms = metaWords.length ? metaWords : rawWords;
  const scored = views
    .map((view) => {
      const meta = `${JSON.stringify(view.links)} ${JSON.stringify(view.sources)}`.toLowerCase();
      const metaScore = metaTerms.reduce((sum, word) => sum + (meta.includes(word) ? 5 : 0), 0);
      return { view, score: (scores.get(view.id) ?? 0) + metaScore };
    })
    .filter((x) => x.score > 0);
  if (scored.length) {
    return scored
      .sort((a, b) => b.score - a.score || b.view.observed.localeCompare(a.view.observed))
      .slice(0, limit)
      .map((x) => x.view);
  }
  const fallbackTerms = significant.length ? significant : rawWords;
  return views
    .map((view) => {
      const text = `${view.title} ${view.tags.join(' ')} ${view.body}`.toLowerCase();
      return {
        view,
        score: fallbackTerms.reduce((sum, word) => sum + (text.includes(word) ? 1 : 0), 0),
      };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.view.observed.localeCompare(a.view.observed))
    .slice(0, limit)
    .map((x) => x.view);
}
