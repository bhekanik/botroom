import { MessageTarget, type MessageTargetValue } from '../../../contracts/index.ts';
import { defaultViewEntries, type TranscriptEntry } from './transcript-view.ts';

type Message = { role?: unknown; content?: unknown; messageTarget?: unknown };
type TargetEntry = TranscriptEntry & { kind?: unknown };

export function messageTargets<T extends TargetEntry>(entries: readonly T[]): T[] {
  return entries.map((entry) => {
    if (!Array.isArray(entry.model)) return entry;
    return {
      ...entry,
      model: entry.model.map((message: unknown, messageIndex: number) => {
        if (!message || typeof message !== 'object') return message;
        return { ...message, messageTarget: { entryId: String(entry.id), messageIndex } };
      }),
    };
  });
}

export function targetMessage(
  entries: readonly TargetEntry[],
  input: MessageTargetValue,
): { target: MessageTargetValue; role: 'user' | 'assistant'; text: string } | null {
  const target = MessageTarget.parse(input);
  const entry = entries.find((entry) => String(entry.id) === target.entryId);
  if (!entry || entry.kind === 'pi.reset') return null;
  const shown = defaultViewEntries(messageTargets([entry]))[0];
  const messages: Message[] = Array.isArray(shown?.model) ? shown.model : [];
  for (const message of messages) {
    const identity = MessageTarget.safeParse(message.messageTarget);
    if (
      !identity.success ||
      identity.data.messageIndex !== target.messageIndex ||
      (message.role !== 'user' && message.role !== 'assistant')
    )
      continue;
    const text =
      typeof message.content === 'string'
        ? message.content
        : Array.isArray(message.content)
          ? message.content
              .flatMap((part: unknown) =>
                part &&
                typeof part === 'object' &&
                'type' in part &&
                part.type === 'text' &&
                'text' in part &&
                typeof part.text === 'string'
                  ? [part.text]
                  : [],
              )
              .join('\n')
          : '';
    if (text.trim()) return { target, role: message.role, text };
  }
  return null;
}
