import type { PiEntry } from './pi-entry.ts';

export type WindowMode = 'tail' | 'before' | 'after' | 'around' | 'entry';
export type WindowRequest = { mode: WindowMode; value: string | null; limit: number | null };
export type TranscriptQuery = WindowRequest & { chat: string };
export type TranscriptWindow = {
  start: number;
  firstId: PiEntry['id'] | null;
  lastId: PiEntry['id'] | null;
  total: number;
  hasEarlier: boolean;
  hasLater: boolean;
};

export type TranscriptPage<Entry extends PiEntry> = { entries: Entry[]; window: TranscriptWindow };

export const TAIL_WINDOW = 150;
const MAX_LIMIT = 200;

const PARAMS = new Set(['chat', 'before', 'after', 'around', 'entry', 'limit']);

export class WindowError extends Error {
  declare status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const startsTurn = (entry: PiEntry) =>
  entry.kind === 'botroom.input' || (entry.model || []).some((message) => message?.role === 'user');

function turnStart(entries: readonly PiEntry[], index: number): number {
  let i = Math.max(0, Math.min(index, entries.length));
  while (i > 0 && i < entries.length && !startsTurn(entries[i]!)) i--;
  return i;
}

function turnEnd(entries: readonly PiEntry[], index: number): number {
  let i = index + 1;
  while (i < entries.length && !startsTurn(entries[i]!)) i++;
  return i;
}

const indexOfId = (entries: readonly PiEntry[], id: string | null) =>
  entries.findLastIndex((entry) => String(entry.id) === id);

export function parseTranscriptQuery(params: URLSearchParams): TranscriptQuery {
  for (const key of params.keys())
    if (!PARAMS.has(key)) throw new WindowError('Unsupported transcript query.');
  const chat = params.get('chat');
  if (!chat) throw new WindowError('Choose a chat.');
  const cursors = (['before', 'after', 'around', 'entry'] as const).filter((key) =>
    params.has(key),
  );
  if (cursors.length > 1) throw new WindowError('Use one of before, after, around or entry.');
  let limit: number | null = null;
  if (params.has('limit')) {
    const raw = params.get('limit')!;
    if (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) > MAX_LIMIT)
      throw new WindowError('limit must be a whole number from 1 to 200.');
    limit = Number(raw);
  }
  const mode: WindowMode = cursors[0] ?? 'tail';
  const value = mode === 'tail' ? null : params.get(mode);
  if (mode !== 'tail' && (!value || value.length > 200))
    throw new WindowError(`${mode} must name an entry or run.`);
  return { chat, mode, value, limit };
}

export function sliceTranscript<Entry extends PiEntry>(
  entries: readonly Entry[],
  { mode, value, limit }: WindowRequest,
): TranscriptPage<Entry> {
  const total = entries.length;
  const size = limit ?? (mode === 'after' ? MAX_LIMIT : TAIL_WINDOW);
  let start: number, end: number;
  if (mode === 'tail') {
    end = total;
    start = turnStart(entries, total - size);
  } else if (mode === 'before') {
    const at = indexOfId(entries, value);
    if (at < 0)
      throw new WindowError('That point in the conversation is no longer there. Reload it.', 409);
    end = at;
    start = turnStart(entries, at - size);
  } else if (mode === 'after') {
    const at = indexOfId(entries, value);
    if (at < 0)
      throw new WindowError('That point in the conversation is no longer there. Reload it.', 409);
    start = at + 1;
    end = Math.min(total, start + size);
  } else {
    const at =
      mode === 'entry'
        ? indexOfId(entries, value)
        : entries.findIndex(
            (entry) => entry.kind === 'botroom.input' && entry.data?.runId === value,
          );
    if (at < 0)
      throw new WindowError(
        mode === 'entry'
          ? 'That entry is no longer there. Reload the conversation.'
          : 'That run is not in this conversation.',
        mode === 'entry' ? 409 : 404,
      );
    start = turnStart(entries, at - Math.floor(size / 4));
    end = Math.max(
      Math.min(total, start + size),
      mode === 'around' ? turnEnd(entries, at) : at + 1,
    );
  }
  const page = entries.slice(start, end);
  return {
    entries: page,
    window: {
      start,
      firstId: page[0]?.id ?? null,
      lastId: page.at(-1)?.id ?? null,
      total,
      hasEarlier: start > 0,
      hasLater: end < total,
    },
  };
}

export function windowView<View extends { entries?: PiEntry[] } | null | undefined>(view: View) {
  if (!view || !Array.isArray(view.entries)) return view;
  const { entries, window } = sliceTranscript(view.entries, {
    mode: 'tail',
    value: null,
    limit: null,
  });
  return { ...view, entries, window };
}
