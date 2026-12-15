import type { Row } from '@/transcript';

type Message = Extract<Row, { kind: 'user' | 'bot' }>;
const isMessage = (row: Row): row is Message => row.kind === 'user' || row.kind === 'bot';

export function replacementsOf(rows: readonly Row[]): Map<string, string> {
  const replacements = new Map<string, string>();
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at]!;
    if (!isMessage(row) || !row.superseded) continue;
    for (let next = at + 1; next < rows.length; next++) {
      const candidate = rows[next]!;
      if (isMessage(candidate) && candidate.kind === row.kind && !candidate.superseded) {
        replacements.set(row.key, candidate.key);
        break;
      }
    }
  }
  return replacements;
}
