import { markUncheckedLinks } from '../result-links.ts';
import type { PiEntry, PiMessage } from '../record/pi-entry.ts';

function textOf(message: PiMessage): string {
  return (
    Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }]
  )
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

export function selectTurnReply(
  turn: readonly PiEntry[],
  removed: ReadonlyMap<string, Parameters<typeof markUncheckedLinks>[1]>,
): { text: string; piEntryId: string } | null {
  const replies = turn.filter((entry) =>
    (entry.model || []).some(
      (message) => message.role === 'assistant' && !message.errorMessage && textOf(message).trim(),
    ),
  );
  if (!replies.length) return null;
  const join = (onlyFinal: boolean) =>
    replies
      .flatMap((entry) =>
        entry
          .model!.filter(
            (message) =>
              message.role === 'assistant' &&
              !message.errorMessage &&
              (!onlyFinal || message.stopReason !== 'toolUse'),
          )
          .map((message) =>
            markUncheckedLinks(textOf(message), removed.get(String(entry.id)) ?? []),
          ),
      )
      .filter((part) => part.trim())
      .join('\n\n');
  const text = join(true) || join(false);
  return text ? { text, piEntryId: String(replies.at(-1)!.id) } : null;
}
