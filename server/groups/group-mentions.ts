import type { GroupMember } from './group-runner-types.ts';

const MENTION = /(?<![\p{L}\p{N}_])@([\p{L}\p{N}_][\p{L}\p{N}_ .'-]{0,79})/gu;

export function mentionedBots(
  content: string,
  bots: Iterable<{ id: string; name: string }>,
): string[] {
  const found: string[] = [];
  const byName = [...bots].sort((a, b) => b.name.length - a.name.length);
  for (const match of content.matchAll(MENTION)) {
    const text = match[1]!.toLowerCase();
    const bot = byName.find(
      (candidate) =>
        text.startsWith(candidate.name.toLowerCase()) &&
        !/[\p{L}\p{N}_]/u.test(text.charAt(candidate.name.length)),
    );
    if (bot && !found.includes(bot.id)) found.push(bot.id);
  }
  return found;
}

export function escalatedPeople(text: unknown, members: GroupMember[]): string[] {
  const named = members.filter(
    (member) => typeof member.name === 'string' && member.name.trim(),
  ) as { key: string; name: string }[];
  const twice = new Set(
    named
      .map((member) => member.name.toLowerCase())
      .filter((name, index, all) => all.indexOf(name) !== index),
  );
  const byName = named
    .filter((member) => !twice.has(member.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  for (const line of String(text ?? '').split('\n')) {
    const match = /^[ \t]*@(.+)$/u.exec(line);
    if (!match) continue;
    const rest = match[1]!.toLowerCase();
    const member = byName.find(
      (candidate) =>
        rest.startsWith(candidate.name.toLowerCase()) &&
        !/[\p{L}\p{N}_]/u.test(rest.charAt(candidate.name.length)),
    );
    if (member && !found.includes(member.key)) found.push(member.key);
  }
  return found;
}
