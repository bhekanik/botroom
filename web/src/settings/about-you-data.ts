import type { AboutYouEntry } from '../../../contracts/generated/api-types.generated.ts';

export const aboutYouKey = ['about-you'] as const;

export const CATEGORY_LABELS = {
  basics: 'Basics',
  family: 'Family',
  relationships: 'Relationships',
  health: 'Health',
  faith: 'Faith',
  finances: 'Money',
  work: 'Work',
  home: 'Home',
  food: 'Food',
  interests: 'Interests',
  preferences: 'Likes and dislikes',
  other: 'Other',
} as const satisfies Record<string, string>;
const LABELS = new Map<string, string>(Object.entries(CATEGORY_LABELS));
export function categoryLabel(category: string): string {
  return LABELS.get(category) ?? 'Other';
}

export function groupByCategory(
  entries: readonly AboutYouEntry[],
  categories: readonly string[],
): { category: string; entries: AboutYouEntry[] }[] {
  const order = categories.length ? categories : Object.keys(CATEGORY_LABELS);
  const known = new Set(order);
  const groups = order.map((category) => ({
    category,
    entries: entries.filter((entry) => entry.category === category),
  }));
  const other = groups.find((group) => group.category === 'other');
  const stray = entries.filter((entry) => !known.has(entry.category));
  if (stray.length) {
    if (other) other.entries.push(...stray);
    else groups.push({ category: 'other', entries: stray });
  }
  return groups.filter((group) => group.entries.length > 0);
}

export function sourceWords(entry: AboutYouEntry, botName: string | null): string {
  if (entry.origin === 'manual') return 'Added by you';
  if (entry.origin === 'dream') return 'Dreaming noticed it, and you said yes';
  if (entry.origin === 'helper') return 'A helper noticed it, and you said yes';
  if (entry.origin === 'note') return botName ? `From ${botName}’s notes` : 'From a bot’s notes';
  return botName ? `From ${botName}` : 'From a chat';
}

const day = (at: number) =>
  new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const said = (quote: string) => `“${quote}”`;

export function whyWords(entry: AboutYouEntry, botName: string | null): string[] {
  const lines: string[] = [];
  if (entry.origin === 'manual') lines.push(`You added this yourself on ${day(entry.created)}.`);
  else if (entry.origin === 'dream')
    lines.push(
      `${botName ?? 'A bot'} noticed this while dreaming and asked you. You said it was right on ${day(entry.created)}.`,
    );
  else if (entry.origin === 'helper')
    lines.push(
      `${botName ?? 'A bot'} asked a helper to read something, and the helper noticed this. The bot asked you, and you said it was right on ${day(entry.created)}.`,
    );
  else if (entry.origin === 'note')
    lines.push(
      `${botName ?? 'A bot'} had this in its own notes and moved it here while dreaming on ${day(entry.created)}.`,
    );
  else if (entry.origin === 'stated')
    lines.push(
      `You told ${botName ?? 'a bot'}, and it saved this while dreaming on ${day(entry.created)}.`,
    );
  else lines.push(`You told ${botName ?? 'a bot'} on ${day(entry.created)}.`);
  if (entry.quote)
    lines.push(
      entry.origin === 'dream'
        ? `It rests on your words: ${said(entry.quote)}`
        : entry.origin === 'note'
          ? `The note says: ${said(entry.quote)}`
          : `You said: ${said(entry.quote)}`,
    );
  else if (entry.origin === 'chat' && entry.earlier.length === 0)
    lines.push('The exact words weren’t kept for this one.');
  const [latest] = entry.earlier;
  if (latest) lines.push(`You changed the words on ${day(latest.changedAt)}.`);
  for (const before of entry.earlier) lines.push(`Before: ${said(before.text)}`);
  return lines;
}

export function forgetPreview(entry: AboutYouEntry): string {
  const parts = [`the line ${said(entry.text)}`];
  if (entry.quote)
    parts.push(
      `${entry.origin === 'note' ? 'the note’s words' : 'your words'} ${said(entry.quote)}`,
    );
  if (entry.earlier.length)
    parts.push(
      `${entry.earlier.length} earlier ${entry.earlier.length === 1 ? 'wording' : 'wordings'}`,
    );
  const last = parts.pop();
  return `Forget removes ${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}
