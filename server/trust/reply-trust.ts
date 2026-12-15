interface MessagePart {
  type?: unknown;
  text?: unknown;
}
interface TranscriptMessage {
  role?: unknown;
  isError?: unknown;
  content?: MessagePart[] | string | null;
}
interface TranscriptEntry {
  id?: unknown;
  kind?: unknown;
  data?: { runId?: unknown } | null;
  model?: TranscriptMessage[] | null;
}
interface ReplyTrustOptions {
  readOutside?: (runId: string) => unknown;
  urlsOf?: (text: string) => Iterable<string>;
}
type EntryRef = { id?: unknown } | null | undefined;

const textOf = (message: TranscriptMessage | null | undefined): string =>
  (Array.isArray(message?.content) ? message.content : [{ type: 'text', text: message?.content }])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');

export function replyTrust(
  entries: TranscriptEntry[] | null | undefined,
  { readOutside, urlsOf = () => [] }: ReplyTrustOptions = {},
) {
  const runOf = new Map<unknown, string | null>(),
    outputs = new Map<string, string[]>();
  let run: string | null = null;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.kind === 'botroom.input')
      run = typeof entry.data?.runId === 'string' ? entry.data.runId : null;
    if (entry?.id === undefined) continue;
    runOf.set(
      entry.id,
      entry.kind === 'botroom.schedule-reply' && typeof entry.data?.runId === 'string'
        ? entry.data.runId
        : run,
    );
    if (!run) continue;
    for (const message of Array.isArray(entry.model) ? entry.model : []) {
      if (message?.role !== 'toolResult' || message.isError) continue;
      const list = outputs.get(run) ?? [];
      list.push(textOf(message));
      outputs.set(run, list);
    }
  }
  const marks = new Map<string, boolean>(),
    returned = new Map<string, Set<string>>();
  const runFor = (entry: EntryRef): string | null => runOf.get(entry?.id) ?? null;
  return {
    marked(entry: EntryRef) {
      const id = runFor(entry);
      if (!id || typeof readOutside !== 'function') return false;
      if (!marks.has(id)) marks.set(id, readOutside(id) === true);
      return marks.get(id)!;
    },
    run(entry: EntryRef) {
      return runFor(entry);
    },
    returned(entry: EntryRef) {
      const id = runFor(entry);
      if (!id) return new Set<string>();
      if (!returned.has(id))
        returned.set(id, new Set((outputs.get(id) ?? []).flatMap((text) => [...urlsOf(text)])));
      return returned.get(id)!;
    },
  };
}
