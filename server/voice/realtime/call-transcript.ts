export const CALL_OMITTED_MARKER = '[... middle of call omitted ...]';

export function keepCallEnds<Turn>(
  turns: readonly Turn[],
  sizeOf: (turn: Turn) => number,
  limits: { maxChars: number; maxTurns?: number },
): { opening: Turn[]; closing: Turn[]; omitted: number } {
  const maxTurns = limits.maxTurns ?? turns.length;
  const total = turns.reduce((sum, turn) => sum + sizeOf(turn), 0);
  if (total <= limits.maxChars && turns.length <= maxTurns)
    return { opening: [...turns], closing: [], omitted: 0 };
  const openingChars = Math.floor(limits.maxChars / 3);
  const openingTurns = Math.floor(maxTurns / 4);
  let openingEnd = 0;
  let used = 0;
  while (openingEnd < Math.min(turns.length, openingTurns)) {
    const size = sizeOf(turns[openingEnd]!);
    if (used + size > openingChars) break;
    used += size;
    openingEnd += 1;
  }
  let closingStart = turns.length;
  while (closingStart > openingEnd && turns.length - closingStart < maxTurns - openingEnd) {
    const size = sizeOf(turns[closingStart - 1]!);
    if (used + size > limits.maxChars) break;
    used += size;
    closingStart -= 1;
  }
  return {
    opening: turns.slice(0, openingEnd),
    closing: turns.slice(closingStart),
    omitted: closingStart - openingEnd,
  };
}
