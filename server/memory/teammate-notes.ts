import { ftsScores, searchTerms } from './knowledge-search.ts';
import type { Knowledge } from './knowledge.ts';

const TEAMMATES_NAMED = 3;

export type TeammateMatch = { bot: string; matchingNotes: number };

export function teammatesHolding(
  knowledge: Pick<Knowledge, 'notes' | 'eligible' | 'db'>,
  botId: string,
  query: string,
  { chatId, teammates }: { chatId: string; teammates: readonly { id: string; name: string }[] },
): TeammateMatch[] {
  const { significant } = searchTerms(query);
  if (!significant.length || !teammates.length) return [];
  const scores = ftsScores(knowledge.db, significant);
  const scope = { chatId };
  const notes = knowledge.notes().filter((note) => scores.has(note.id));
  const own = notes
    .filter((note) => knowledge.eligible(botId, note, scope))
    .reduce((best, note) => Math.max(best, scores.get(note.id)!), 0);
  const needed = Math.min(2, significant.length);
  const holds = (note: (typeof notes)[number]) => {
    const words = new Set(
      searchTerms(`${note.title} ${note.tags.join(' ')} ${note.body}`).significant,
    );
    return significant.filter((term) => words.has(term)).length >= needed;
  };
  return teammates
    .filter((teammate) => teammate.id !== botId)
    .map((teammate) => {
      const held = notes.filter(
        (note) =>
          note.botId === teammate.id &&
          !knowledge.eligible(botId, note, scope) &&
          knowledge.eligible(teammate.id, note, scope) &&
          scores.get(note.id)! > own &&
          holds(note),
      );
      return {
        bot: teammate.name,
        matchingNotes: held.length,
        best: held.reduce((best, note) => Math.max(best, scores.get(note.id)!), 0),
      };
    })
    .filter((match) => match.matchingNotes > 0)
    .sort((a, b) => b.best - a.best || a.bot.localeCompare(b.bot))
    .slice(0, TEAMMATES_NAMED)
    .map(({ bot, matchingNotes }) => ({ bot, matchingNotes }));
}
