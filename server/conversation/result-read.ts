import { INLINE_RESULT_CHARS, RESULT_READ, cleanBody, resultText } from '../trust/index.ts';
import type { PiEntry } from './record/pi-entry.ts';

export const RESULT_READ_CHARS = INLINE_RESULT_CHARS;

const NOT_FOUND =
  'No long result in this conversation has that handle. Use the handle from the "[Long result: ...]" line at the end of a result.';

export function readStoredResult(
  entries: readonly PiEntry[],
  {
    handle,
    offset = 0,
    length = RESULT_READ_CHARS,
  }: { handle: string; offset?: number; length?: number },
): string {
  const message = entries
    .flatMap((entry) => entry.model ?? [])
    .find(
      (candidate) =>
        candidate.role === 'toolResult' &&
        candidate.toolCallId === handle &&
        candidate.toolName !== RESULT_READ,
    );
  if (!message) throw new Error(NOT_FOUND);
  const text = cleanBody(resultText(message));
  if (offset >= text.length && text.length > 0)
    throw new Error(
      `The offset ${offset} is past the end. That result has ${text.length} characters; read from an offset below that.`,
    );
  let end = Math.min(text.length, offset + Math.min(length, RESULT_READ_CHARS));
  const last = text.charCodeAt(end - 1);
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end += end - 1 > offset ? -1 : 1;
  return `${JSON.stringify({
    handle,
    tool: message.toolName ?? 'unknown',
    offset,
    length: end - offset,
    total: text.length,
    next: end < text.length ? end : null,
  })}\n${text.slice(offset, end)}`;
}
