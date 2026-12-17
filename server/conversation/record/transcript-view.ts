import { PREFERENCE_TOOLS, visibleIn, type RowKind } from '../../../contracts/index.ts';
import { coordinatorInput } from '../../../contracts/index.ts';

type Part = { type?: unknown; text?: unknown; id?: unknown; name?: unknown };
type Message = {
  role?: unknown;
  content?: unknown;
  errorMessage?: unknown;
  quiet?: unknown;
  toolCallId?: unknown;
  isError?: unknown;
};
export type TranscriptEntry = { id: unknown; kind?: unknown; data?: unknown; model?: unknown };

const MADE_SOMETHING = new Set(['show_html', 'publish_page']);
const SEARCH = 'web_search';

const parts = (message: Message): Part[] =>
  Array.isArray(message.content)
    ? message.content.filter((part): part is Part => !!part && typeof part === 'object')
    : [];
const hasText = (message: Message) =>
  typeof message.content === 'string'
    ? message.content.trim() !== ''
    : parts(message).some(
        (part) => part.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '',
      );
const shown = (kind: RowKind) => visibleIn('default', { kind });

const messagesOf = (entry: TranscriptEntry): Message[] =>
  Array.isArray(entry.model) ? (entry.model as Message[]) : [];

function searchSetup(message: Message): Part[] | null {
  if (message.isError === true) return null;
  const output =
    typeof message.content === 'string'
      ? message.content
      : parts(message)
          .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
          .join('\n');
  let head: unknown;
  try {
    head = JSON.parse(output.split('\n', 1)[0]!);
  } catch {
    return null;
  }
  if (!head || typeof head !== 'object') return null;
  const { status, resumable } = head as { status?: unknown; resumable?: unknown };
  if (status !== 'no_key') return null;
  const mark = typeof resumable === 'boolean' ? { status, resumable } : { status };
  return [{ type: 'text', text: JSON.stringify(mark) }];
}

function markedCalls(entries: readonly TranscriptEntry[]): Map<string, Part[]> {
  const all = entries.flatMap(messagesOf);
  const marks = new Map<string, Part[]>();
  const searches = new Set<string>();
  const files = new Set<string>();
  for (const message of all) {
    if (message.role !== 'assistant') continue;
    for (const part of parts(message)) {
      if (part.type !== 'toolCall' || typeof part.id !== 'string') continue;
      if (PREFERENCE_TOOLS.has(String(part.name))) marks.set(part.id, []);
      else if (part.name === 'save_to_library') files.add(part.id);
      else if (part.name === SEARCH) searches.add(part.id);
    }
  }
  for (const message of all) {
    if (message.role !== 'toolResult' || typeof message.toolCallId !== 'string') continue;
    if (files.has(message.toolCallId) && message.isError !== true) {
      for (const part of parts(message)) {
        if (part.type !== 'text' || typeof part.text !== 'string') continue;
        try {
          const { deliveredArtifactId } = JSON.parse(part.text);
          if (typeof deliveredArtifactId === 'string' && deliveredArtifactId)
            marks.set(message.toolCallId, [
              { type: 'text', text: JSON.stringify({ deliveredArtifactId }) },
            ]);
        } catch {
          continue;
        }
      }
    }
    if (!searches.has(message.toolCallId)) continue;
    const mark = searchSetup(message);
    if (mark) marks.set(message.toolCallId, mark);
  }
  return marks;
}

function madeCalls(entries: readonly TranscriptEntry[]): Set<string> {
  const all = entries.flatMap(messagesOf);
  const answered = new Set(
    all.flatMap((message) =>
      message.role === 'toolResult' &&
      message.isError !== true &&
      typeof message.toolCallId === 'string'
        ? [message.toolCallId]
        : [],
    ),
  );
  return new Set(
    all.flatMap((message) =>
      message.role === 'assistant'
        ? parts(message).flatMap((part) =>
            part.type === 'toolCall' &&
            MADE_SOMETHING.has(String(part.name)) &&
            typeof part.id === 'string' &&
            answered.has(part.id)
              ? [part.id]
              : [],
          )
        : [],
    ),
  );
}

function entryInView(
  entry: TranscriptEntry,
  made: ReadonlySet<string>,
  marked: ReadonlyMap<string, Part[]>,
): TranscriptEntry | null {
  if (coordinatorInput(entry)) return null;
  const messages = messagesOf(entry);
  if (entry.kind === 'pi.reset') return messages.length && shown('notification') ? entry : null;
  const kept = messages.flatMap((message): Message[] => {
    if (message.role === 'user') return hasText(message) && shown('user') ? [message] : [];
    if (message.role === 'toolResult') {
      if (typeof message.toolCallId !== 'string') return [];
      if (made.has(message.toolCallId)) return [message];
      const mark = marked.get(message.toolCallId);
      return mark ? [{ ...message, content: mark }] : [];
    }
    if (message.role !== 'assistant') return [];
    const says = hasText(message) && message.quiet !== true && shown('bot');
    const failed =
      typeof message.errorMessage === 'string' && message.errorMessage !== '' && shown('failure');
    if (typeof message.content === 'string') return says || failed ? [message] : [];
    const content = parts(message).filter((part) =>
      part.type === 'toolCall'
        ? typeof part.id === 'string' && made.has(part.id)
        : part.type !== 'text' || says,
    );
    const marks = parts(message).flatMap((part) =>
      part.type === 'toolCall' && typeof part.id === 'string' && marked.has(part.id)
        ? [{ type: 'toolCall', id: part.id, name: part.name, arguments: {} }]
        : [],
    );
    if (says || failed || content.some((part) => part.type === 'toolCall'))
      return [{ ...message, content: [...content, ...marks] }];
    return marks.length ? [{ ...message, content: marks }] : [];
  });
  return kept.length ? { ...entry, model: kept } : null;
}

const STEER_SUPERSEDED_ERRORS = new Set([
  'Private input preparation failed; no provider request was sent.',
  'A new message is waiting for the next step. No provider request was sent.',
]);

function isSteerSupersededFailure(
  entries: readonly TranscriptEntry[],
  index: number,
  entry: TranscriptEntry,
): boolean {
  const messages = messagesOf(entry);
  if (messages.length === 0) return false;
  const onlyPrepFailure = messages.every(
    (message) =>
      message.role === 'assistant' &&
      !hasText(message) &&
      typeof message.errorMessage === 'string' &&
      STEER_SUPERSEDED_ERRORS.has(message.errorMessage) &&
      !parts(message).some((part) => part.type === 'toolCall'),
  );
  if (!onlyPrepFailure) return false;
  for (let i = index + 1; i < entries.length; i += 1) {
    const next = entries[i]!;
    if (next.kind === 'botroom.steer') return true;
    if (next.kind === 'botroom.input') return false;
  }
  return false;
}

export function defaultViewEntries<T extends TranscriptEntry>(entries: readonly T[]): T[] {
  const made = madeCalls(entries);
  const marked = markedCalls(entries);
  return entries.flatMap((entry, index) => {
    if (isSteerSupersededFailure(entries, index, entry)) return [];
    const inView = entryInView(entry, made, marked);
    return inView ? [inView as T] : [];
  });
}
