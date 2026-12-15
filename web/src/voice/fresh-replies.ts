import type { Row } from '@/transcript';

export type BotRow = Extract<Row, { kind: 'bot' }>;

export function repliesAfter(
  bots: BotRow[],
  newestSeen: string | null,
  seen: ReadonlySet<string>,
): BotRow[] {
  if (newestSeen === null) return bots.filter((row) => !seen.has(row.key));
  const at = bots.findIndex((row) => row.key === newestSeen);
  return at < 0 ? [] : bots.slice(at + 1).filter((row) => !seen.has(row.key));
}
