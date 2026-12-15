import { stepWords, validateAction } from '../computers/index.ts';
import type { Crossing } from '../computers/index.ts';

export function computerCallWords(
  requested: unknown,
  crossing: Crossing | null | undefined,
): string | null {
  let action;
  try {
    action = validateAction(requested);
  } catch {
    return null;
  }
  return stepWords(action, crossing);
}
