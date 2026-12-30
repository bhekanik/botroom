import type { CallTranscriptTurn } from './post-call.ts';
import type { RealtimeCallbacks, RealtimeToolCall } from './protocol.ts';

export type BackgroundLookupResult = {
  label: string;
  output: string;
};

export const END_CALL_ACK = JSON.stringify({
  ok: true,
  status: 'ending_call',
  instruction: 'Say one brief goodbye now. The call will end once you finish speaking.',
});

export function parseRealtimeActArgs(
  parsed: Record<string, unknown>,
  botName: string,
): { request: string; executeNow: boolean; statusLabel: string } {
  const request =
    typeof parsed.request === 'string' && parsed.request.trim()
      ? parsed.request.trim()
      : JSON.stringify(parsed);
  const executeNow = parsed.execute_now === true;
  const statusLabel =
    typeof parsed.status_label === 'string' && parsed.status_label.trim()
      ? parsed.status_label.trim()
      : executeNow
        ? `Working with ${botName}`
        : `Checking with ${botName}`;
  return { request, executeNow, statusLabel };
}

export function backgroundLookupAck(label: string): string {
  return JSON.stringify({
    status: 'running_in_background',
    lookup: label,
    instruction:
      'This read-only lookup is running silently in the background. Say in one short sentence that you are checking that while you keep going, and immediately move on to the next item or topic without waiting. Do not forget to report back when the result arrives.',
  });
}

export function formatBackgroundLookupResults(
  items: readonly BackgroundLookupResult[],
  afterUserSpeech = false,
): string {
  const lines = items.map((item) => `[Background lookup finished (${item.label})]: ${item.output}`);
  const followUp = afterUserSpeech
    ? 'IMPORTANT: You promised the caller you would look this up. Make sure you report this finding clearly in 1 to 2 short spoken sentences in this reply so it is not forgotten, as well as addressing what the caller just said.'
    : 'You promised the caller you would look this up. Report this finding clearly in 1 to 2 short spoken sentences right now, then continue where you left off.';
  return `${lines.join('\n')}\n${followUp}`;
}

export function createBackgroundLookupQueue(
  onDeliver: (text: string, triggerResponse: boolean) => void,
) {
  const pending: BackgroundLookupResult[] = [];
  const active = new Map<string, string>();

  return {
    started(id: string, label: string): void {
      active.set(id, label);
    },
    finished(id: string): boolean {
      active.delete(id);
      return active.size === 0;
    },
    hasActive(): boolean {
      return active.size > 0;
    },
    activeLabels(): string[] {
      return [...active.values()];
    },
    enqueue(label: string, output: string): void {
      const clean = output.trim();
      if (!clean) return;
      pending.push({ label, output: clean });
    },
    hasPending(): boolean {
      return pending.length > 0;
    },
    drainPending(): BackgroundLookupResult[] {
      return pending.splice(0);
    },
    flush(triggerResponse: boolean): boolean {
      if (pending.length === 0) return false;
      const batch = pending.splice(0);
      onDeliver(formatBackgroundLookupResults(batch, !triggerResponse), triggerResponse);
      return true;
    },
    clear(): void {
      pending.length = 0;
      active.clear();
    },
  };
}

export type BackgroundLookupQueue = ReturnType<typeof createBackgroundLookupQueue>;

export function checkEndCallAgainstLookups(
  queue: BackgroundLookupQueue,
  callerAllowedEnd: boolean,
): { blocked: true; output: string } | { blocked: false } {
  if (queue.hasPending()) {
    const batch = queue.drainPending();
    return {
      blocked: true,
      output: JSON.stringify({
        ok: false,
        status: 'cannot_end_yet',
        reason: 'unreported_lookup_results',
        results: batch,
        instruction:
          'Do NOT end the call yet. You have finished lookup results that you promised to check and have not reported to the caller yet. Report these findings briefly now and ask if they need anything else before hanging up.',
      }),
    };
  }
  if (queue.hasActive() && !callerAllowedEnd) {
    const labels = queue.activeLabels();
    return {
      blocked: true,
      output: JSON.stringify({
        ok: false,
        status: 'cannot_end_yet',
        reason: 'lookups_still_running',
        active_lookups: labels,
        instruction: `Do NOT end the call yet. You are still checking: ${labels.join(', ')}. Tell the caller in one short sentence that you are still checking that and ask whether they want to wait a moment for the answer or hang up now and get it in the call summary. Call end_call again with caller_allowed_end: true ONLY if the caller explicitly says it is fine to hang up without waiting.`,
      }),
    };
  }
  return { blocked: false };
}

export function runBackgroundLookup(options: {
  queue: BackgroundLookupQueue;
  callbacks: Pick<RealtimeCallbacks, 'onToolCall' | 'onToolStatus'>;
  call: RealtimeToolCall;
  statusLabel: string;
  isClosed: () => boolean;
  canFlushNow: () => boolean;
  hasOtherActiveTools?: () => boolean;
}): void {
  const { queue, callbacks, call, statusLabel, isClosed, canFlushNow, hasOtherActiveTools } =
    options;
  void callbacks
    .onToolCall({ ...call, executeNow: false })
    .then(
      (output) => {
        if (isClosed()) return;
        queue.enqueue(statusLabel, output);
        if (canFlushNow()) queue.flush(true);
      },
      (error) => {
        if (isClosed()) return;
        const detail = error instanceof Error ? error.message : 'Lookup failed.';
        queue.enqueue(statusLabel, `Lookup error: ${detail}`);
        if (canFlushNow()) queue.flush(true);
      },
    )
    .finally(() => {
      if (queue.finished(call.id) && !hasOtherActiveTools?.()) {
        callbacks.onToolStatus(null);
      }
    });
}

export function isImmediateActionRequest(text: string): boolean {
  return /\b(?:do (?:that|it|this) (?:right )?now|handle (?:that|it|this) (?:right )?now|send (?:that|it|this) (?:right )?now|cancel (?:that|it|this) (?:right )?now|right now|immediately)\b/i.test(
    text,
  );
}

export function collectRecentCallContext(
  turns: readonly CallTranscriptTurn[],
  now: number,
): { recentUser: string | null; recentDialogue: CallTranscriptTurn[] } {
  const recentDialogue = turns.filter((turn) => now - turn.at <= 120_000).slice(-6);
  const userParts: string[] = [];
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    if (now - turn.at > 20_000) break;
    if (turn.role === 'user') {
      userParts.unshift(turn.text);
    } else if (userParts.length > 0) {
      break;
    }
  }
  const recentUser = userParts.length > 0 ? userParts.join(' ').trim() : null;
  return { recentUser, recentDialogue };
}
