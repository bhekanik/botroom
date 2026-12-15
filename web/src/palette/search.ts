import type { Bot, WorkspaceState } from '@/data';

export function terms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}
export function matches(texts: readonly string[], words: readonly string[]): boolean {
  const haystack = texts.join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function searchBots(bots: readonly Bot[], query: string): Bot[] {
  const words = terms(query);
  return words.length
    ? bots.filter(
        (bot) =>
          matches([bot.name], words) || bot.formerNames.some((name) => matches([name], words)),
      )
    : [...bots];
}

export function searchGroups(groups: WorkspaceState['groups'], query: string) {
  const words = terms(query);
  return groups.filter(
    (group) => !group.archived && (!words.length || matches([group.name], words)),
  );
}

export function formerMatch(bot: Bot, query: string): string | null {
  const words = terms(query);
  if (!words.length || matches([bot.name], words)) return null;
  return bot.formerNames.find((name) => matches([name], words)) ?? null;
}

export type Ask = { bot: Bot; message: string } | { bot: null; prefix: string };
export function parseAsk(input: string, bots: readonly Bot[]): Ask | null {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('@')) return null;
  const rest = trimmed.slice(1);
  const lower = rest.toLowerCase();
  for (const bot of [...bots].sort((a, b) => b.name.length - a.name.length)) {
    const name = bot.name.toLowerCase();
    if (
      name &&
      lower.startsWith(name) &&
      (rest.length === name.length || /\s/.test(rest[name.length]!))
    ) {
      return { bot, message: rest.slice(name.length).trim() };
    }
  }
  return { bot: null, prefix: rest.trim() };
}
