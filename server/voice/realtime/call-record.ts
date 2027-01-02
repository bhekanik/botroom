import { randomUUID } from 'node:crypto';
import { TOOL_TIMEOUT_HANDOFF, type RealtimeVoiceRuntime } from './call-context.ts';
import type { CallTranscriptTurn } from './post-call.ts';

type CallDetails = {
  engine: string;
  callId: string | null;
  botName: string;
  personName: string | null;
  opening: string | null;
};

export function createCallRecord(options: {
  runtime: RealtimeVoiceRuntime;
  account: string;
  botId: string;
  deskChatId: string;
}) {
  const { runtime, account, botId, deskChatId } = options;
  const startedAt = Date.now();
  const turns: CallTranscriptTurn[] = [];
  const liveActions = new Map<string, { request: string; result: string | null }>();
  const lookups = new Map<string, { request: string; result: string | null }>();
  const details: CallDetails = {
    engine: 'call-cascade',
    callId: null,
    botName: 'Assistant',
    personName: null,
    opening: null,
  };
  const pending = new Set<Promise<unknown>>();
  let saveFailed = false;
  let finished = false;

  const fault = (what: string, error: unknown): void => {
    const detail = error instanceof Error ? error.message : String(error);
    runtime.store.log?.(deskChatId, 'fault', `${what}: ${detail}`);
  };

  const save = (endedAt: number, inProgress: boolean): void => {
    if (!runtime.calls?.saveTranscript) return;
    try {
      const savedId = runtime.calls.saveTranscript({
        account,
        callId: details.callId,
        botId,
        botName: details.botName,
        chatId: deskChatId,
        engine: details.engine,
        startedAt,
        endedAt,
        turns: [...turns],
        inProgress,
      });
      if (typeof savedId === 'string' && savedId.trim()) details.callId = savedId;
      saveFailed = false;
    } catch (error) {
      if (!saveFailed || !inProgress) fault('Could not save the call transcript', error);
      saveFailed = true;
    }
  };

  return {
    turns: turns as readonly CallTranscriptTurn[],
    details,
    recordTurn(role: 'user' | 'assistant', text: string): void {
      const clean = text.trim();
      if (!clean) return;
      const at = Date.now();
      turns.push({ role, text: clean, at });
      if (!finished) save(at, true);
    },
    async track(
      kind: 'act' | 'lookup',
      id: string,
      request: string,
      work: Promise<string>,
    ): Promise<string> {
      const entries = kind === 'act' ? liveActions : lookups;
      entries.set(id, { request, result: null });
      const recorded = work.then((result) => {
        if (result && result !== TOOL_TIMEOUT_HANDOFF && entries.has(id))
          entries.set(id, { request, result });
        return result;
      });
      pending.add(recorded);
      try {
        return await recorded;
      } finally {
        pending.delete(recorded);
      }
    },
    openRequests(): string[] {
      return [...lookups.values(), ...liveActions.values()]
        .filter((entry) => entry.result === null)
        .map((entry) => entry.request);
    },
    lookupsSpoken(ids: readonly string[]): void {
      for (const id of ids) if (lookups.get(id)?.result) lookups.delete(id);
    },
    dropUnansweredLookup(id: string): void {
      if (lookups.get(id)?.result === null) lookups.delete(id);
    },
    async finish(graceMs = 0): Promise<void> {
      if (finished) return;
      finished = true;
      if (turns.length === 0) return;
      const endedAt = Date.now();
      save(endedAt, false);
      if (!runtime.postCallSummary || !turns.some((turn) => turn.role === 'user')) return;
      if (graceMs > 0 && pending.size > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          Promise.allSettled(pending),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, graceMs);
          }),
        ]);
        clearTimeout(timer);
      }
      const open = [...lookups.values()];
      void Promise.resolve()
        .then(() =>
          runtime.postCallSummary!({
            deskChatId,
            account,
            callId: details.callId ?? randomUUID(),
            botId,
            botName: details.botName,
            personName: details.personName,
            durationSec: Math.max(1, Math.round((endedAt - startedAt) / 1000)),
            opening: details.opening,
            transcriptSaved: !saveFailed,
            liveActions: [...liveActions.values()].map((action) => JSON.stringify(action)),
            unresolvedLookups: open
              .filter((lookup) => lookup.result === null)
              .map((lookup) => lookup.request.slice(0, 200)),
            unspokenLookups: open.flatMap((lookup) =>
              lookup.result === null ? [] : [{ request: lookup.request, answer: lookup.result }],
            ),
            turns: [...turns],
          }),
        )
        .catch((error: unknown) => fault('Could not start the call summary', error));
    },
  };
}

export type CallRecord = ReturnType<typeof createCallRecord>;
