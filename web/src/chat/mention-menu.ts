export type MentionBot = { id: string; name: string };

const MAX_MATCHES = 8;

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
