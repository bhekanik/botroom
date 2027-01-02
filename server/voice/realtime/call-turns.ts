export type TranscriptEntryLike = {
  id?: unknown;
  byTaskId?: unknown;
  kind?: string;
  data?: Record<string, unknown> | null;
  model?: Array<{
    role?: string;
    content?: unknown;
    stopReason?: string;
    errorMessage?: unknown;
  }> | null;
};

export function textFromModelContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
        return part.text;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function liveTextFromDoc(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return '';
  const record = doc as Record<string, unknown>;
  if (record.generation && typeof record.generation === 'object') {
    const genMsg = (record.generation as Record<string, unknown>).message;
    if (genMsg && typeof genMsg === 'object') {
      const text = textFromModelContent((genMsg as Record<string, unknown>).content);
      if (text) return text;
    }
  }
  if (typeof record.text === 'string') return record.text;
  if (Array.isArray(record.parts)) return textFromModelContent(record.parts);
  if (Array.isArray(record.content)) return textFromModelContent(record.content);
  if (record.message && typeof record.message === 'object') {
    const msg = record.message as Record<string, unknown>;
    return textFromModelContent(msg.content);
  }
  return '';
}

function assistantTexts(entries: TranscriptEntryLike[], onlyFinal: boolean): string {
  const parts: string[] = [];
  for (const entry of entries) {
    for (const msg of entry.model ?? []) {
      if (msg.role !== 'assistant' || msg.errorMessage) continue;
      if (onlyFinal && msg.stopReason === 'toolUse') continue;
      const text = textFromModelContent(msg.content);
      if (text) parts.push(text);
    }
  }
  return parts.join('\n').trim();
}

export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 5 * 60_000;
export const TOOL_TIMEOUT_HANDOFF =
  'This lookup is still running in the background because it needs more time than a live call allows. Tell the caller you are finishing it in the background and will post the full answer in chat shortly, and ask if they need anything else in the meantime.';

export async function waitForVoiceTurn(
  waitPromise: Promise<unknown>,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<'done' | 'timeout' | 'aborted'> {
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await new Promise<'done' | 'timeout' | 'aborted'>((resolve, reject) => {
      let settled = false;
      const finish = (value: 'done' | 'timeout' | 'aborted') => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onAbort = () => finish('aborted');
      if (signal.aborted) {
        finish('aborted');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs !== undefined && timeoutMs > 0) {
        timeoutTimer = setTimeout(() => finish('timeout'), timeoutMs);
        timeoutTimer.unref?.();
      }
      waitPromise.then(
        () => finish('done'),
        (err) => {
          if (!settled) {
            settled = true;
            signal.removeEventListener('abort', onAbort);
            reject(err);
          }
        },
      );
    });
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}

export function extractReplyAfterRun(
  entries: TranscriptEntryLike[] | undefined,
  runId: string | number,
): string {
  if (!Array.isArray(entries)) return '';
  const key = String(runId);
  const isInput = (entry: TranscriptEntryLike) => entry.kind === 'botroom.input';
  const owned = (entry: TranscriptEntryLike) =>
    entry.byTaskId !== undefined && entry.byTaskId !== null && String(entry.byTaskId) === key;
  let start = entries.findLastIndex(
    (entry) => isInput(entry) && String(entry.data?.runId ?? '') === key,
  );
  if (start < 0) {
    const firstOwned = entries.findIndex(owned);
    if (firstOwned < 0) return '';
    start = entries.slice(0, firstOwned).findLastIndex(isInput);
    if (start < 0) {
      const own = entries.filter(owned);
      return assistantTexts(own, true) || assistantTexts(own, false);
    }
  }
  const after: TranscriptEntryLike[] = [];
  for (let i = start + 1; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (isInput(entry)) break;
    after.push(entry);
  }
  return assistantTexts(after, true) || assistantTexts(after, false);
}
