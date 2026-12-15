export type MentionBot = { id: string; name: string };
export type MentionQuery = { query: string; start: number };

const MAX_MATCHES = 8;

export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const at = /(?:^|\s)@([\p{L}\p{N}_ ]{0,40})$/u.exec(text.slice(0, caret));
  if (!at) return null;
  const query = at[1]!;
  if (/\s{2}|^\s/u.test(query)) return null;
  return { query, start: caret - query.length - 1 };
}

export function mentionMatches<B extends MentionBot>(bots: readonly B[], query: string): B[] {
  const wanted = query.trim().toLowerCase();
  const scored = bots.flatMap((bot) => {
    const name = bot.name.toLowerCase();
    if (!wanted) return [{ bot, rank: 0 }];
    if (name.startsWith(wanted)) return [{ bot, rank: 0 }];
    if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return [{ bot, rank: 1 }];
    return [];
  });
  return scored
    .sort((a, b) => a.rank - b.rank || a.bot.name.localeCompare(b.bot.name))
    .slice(0, MAX_MATCHES)
    .map((entry) => entry.bot);
}

export function insertMention(
  text: string,
  { query, start }: MentionQuery,
  name: string,
): { value: string; caret: number } {
  const after = text.slice(start + 1 + query.length).replace(/^ /, '');
  const head = `${text.slice(0, start)}@${name} `;
  return { value: head + after, caret: head.length };
}
