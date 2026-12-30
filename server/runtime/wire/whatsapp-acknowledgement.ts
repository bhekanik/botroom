import { setTimeout as sleep } from 'node:timers/promises';
import { textFromModelContent } from '../../voice/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';

const MAX_ACKNOWLEDGEMENT_CHARS = 300;

function callsOutcome(content: unknown): boolean {
  return (
    Array.isArray(content) &&
    content.some((part) => part?.type === 'toolCall' && part.name === 'run_outcome')
  );
}

export function openingLine(
  entries: TranscriptEntryLike[],
  runId: string,
): string | null | undefined {
  const start = entries.findLastIndex(
    (entry) => entry.kind === 'botroom.input' && entry.data?.runId === runId,
  );
  if (start < 0) return undefined;
  for (const entry of entries.slice(start + 1)) {
    if (entry.kind === 'botroom.input') return null;
    for (const message of entry.model ?? []) {
      if (message.role !== 'assistant' || message.errorMessage) continue;
      if (message.stopReason !== 'toolUse' || callsOutcome(message.content)) return null;
      const text = textFromModelContent(message.content).trim();
      const usable =
        text.length > 0 &&
        text.length <= MAX_ACKNOWLEDGEMENT_CHARS &&
        text !== 'SILENT_OK' &&
        !/https?:\/\//i.test(text);
      return usable ? text : null;
    }
  }
  return undefined;
}

export function watchForAcknowledgement(input: {
  read: () => Promise<string | null | undefined>;
  send: (text: string) => Promise<unknown>;
  failed: (error: unknown) => void;
  pollMs: number;
}): { stop: () => Promise<string | null> } {
  const stopped = new AbortController();
  const watch = async (): Promise<string | null> => {
    try {
      while (!stopped.signal.aborted) {
        await sleep(input.pollMs, undefined, { signal: stopped.signal });
        const text = await input.read();
        if (stopped.signal.aborted || text === null) return null;
        if (text === undefined) continue;
        await input.send(text);
        return text;
      }
    } catch (error) {
      if (!stopped.signal.aborted) input.failed(error);
    }
    return null;
  };
  const watching = watch();
  return {
    stop: () => {
      stopped.abort();
      return watching;
    },
  };
}
