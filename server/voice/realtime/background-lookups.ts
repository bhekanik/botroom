import type { CallTranscriptTurn } from './post-call.ts';
import type { RealtimeCallbacks, RealtimeToolCall } from './protocol.ts';

export { isImmediateActionRequest } from './action-authority.ts';

export type BackgroundLookupResult = {
  label: string;
  output: string;
  cutOff?: boolean;
};

type TrackedLookup = {
  label: string;
  output: string;
  state: 'running' | 'completed_unspoken';
  delivery: 'held' | 'sent' | 'in_reply' | 'playing';
  heardAt: number;
  cutOff: boolean;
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
      'This read-only lookup is running silently in the background. If you already acknowledged this request, stay silent. Otherwise say in one short sentence that you are checking that while you keep going, and immediately move on to the next item or topic without waiting. Do not forget to report back when the result arrives.',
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
  const cutOff = items.some((item) => item.cutOff)
    ? ' You may have been cut off while reporting this, so do not repeat what the caller already heard.'
    : '';
  return `${lines.join('\n')}\n${followUp}${cutOff} Give only new information. Correct earlier claims explicitly if needed. Do not repeat a question.`;
}

export function createBackgroundLookupQueue(
  onDeliver: (text: string, triggerResponse: boolean) => void,
  onSpoken: (ids: string[]) => void = () => {},
  now: () => number = Date.now,
) {
  const lookups = new Map<string, TrackedLookup>();
  let replyOpen = false;
  let replySpoke = false;

  const completed = () =>
    [...lookups.values()].filter((lookup) => lookup.state === 'completed_unspoken');

  const settlePlayback = (): void => {
    const spoken = [...lookups]
      .filter(([, lookup]) => lookup.delivery === 'playing' && lookup.heardAt <= now())
      .map(([id]) => id);
    if (spoken.length === 0) return;
    for (const id of spoken) lookups.delete(id);
    onSpoken(spoken);
  };

  const unreported = () => {
    settlePlayback();
    return completed().filter(
      (lookup) =>
        lookup.delivery === 'held' ||
        lookup.delivery === 'sent' ||
        (lookup.delivery === 'in_reply' && !replySpoke),
    );
  };

  const openReply = (): void => {
    replyOpen = true;
    replySpoke = false;
    for (const lookup of completed()) if (lookup.delivery === 'sent') lookup.delivery = 'in_reply';
  };

  const hasActive = () => [...lookups.values()].some((lookup) => lookup.state === 'running');

  return {
    started(id: string, label: string): void {
      lookups.set(id, {
        label,
        output: '',
        state: 'running',
        delivery: 'held',
        heardAt: 0,
        cutOff: false,
      });
    },
    discard(id: string) {
      lookups.delete(id);
    },
    completed(id: string, output: string): void {
      const lookup = lookups.get(id);
      if (!lookup) return;
      lookup.state = 'completed_unspoken';
      lookup.output = output.trim() || 'No answer came back.';
    },
    hasActive,
    activeLabels(): string[] {
      return [...lookups.values()]
        .filter((lookup) => lookup.state === 'running')
        .map((lookup) => lookup.label);
    },
    hasUnreported(): boolean {
      return unreported().length > 0;
    },
    sendUnreported(): BackgroundLookupResult[] {
      const batch = unreported();
      for (const lookup of batch) lookup.delivery = 'sent';
      return batch.map(({ label, output, cutOff }) => ({ label, output, cutOff }));
    },
    flush(triggerResponse: boolean): boolean {
      const batch = completed().filter((lookup) => lookup.delivery === 'held');
      if (batch.length === 0) return false;
      for (const lookup of batch) lookup.delivery = 'sent';
      onDeliver(formatBackgroundLookupResults(batch, !triggerResponse), triggerResponse);
      return true;
    },
    replyStarted: openReply,
    replyAudio(): void {
      if (!replyOpen) openReply();
      replySpoke = true;
    },
    replyFinished(reply: { completed: boolean; remainingMs: number }): void {
      if (!replyOpen) return;
      replyOpen = false;
      const heard = reply.completed && replySpoke;
      for (const lookup of completed()) {
        if (lookup.delivery !== 'in_reply') continue;
        lookup.delivery = heard ? 'playing' : 'held';
        lookup.heardAt = now() + reply.remainingMs;
      }
      settlePlayback();
    },
    interrupted(): void {
      settlePlayback();
      replyOpen = false;
      for (const lookup of completed()) {
        if (lookup.delivery !== 'in_reply' && lookup.delivery !== 'playing') continue;
        lookup.delivery = 'held';
        lookup.cutOff = true;
      }
    },
    close(): void {
      settlePlayback();
      lookups.clear();
    },
  };
}

export type BackgroundLookupQueue = ReturnType<typeof createBackgroundLookupQueue>;

export function checkEndCallAgainstLookups(
  queue: BackgroundLookupQueue,
  callerAllowedEnd: boolean,
): { blocked: true; output: string } | { blocked: false } {
  if (queue.hasUnreported()) {
    const batch = queue.sendUnreported();
    return {
      blocked: true,
      output: JSON.stringify({
        ok: false,
        status: 'cannot_end_yet',
        reason: 'unreported_lookup_results',
        results: batch.map(({ label, output }) => ({ label, output })),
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
  isClosed: () => boolean;
  offerResults: () => void;
  hasOtherActiveTools?: () => boolean;
}): void {
  const { queue, callbacks, call, isClosed, offerResults, hasOtherActiveTools } = options;
  void callbacks
    .onToolCall({ ...call, executeNow: false })
    .then(
      (output) => {
        if (isClosed()) return;
        queue.completed(call.id, output);
      },
      (error) => {
        if (isClosed()) return;
        const detail = error instanceof Error ? error.message : 'Lookup failed.';
        queue.completed(call.id, `Lookup error: ${detail}`);
      },
    )
    .then(() => {
      if (isClosed()) return;
      if (!queue.hasActive() && !hasOtherActiveTools?.()) callbacks.onToolStatus(null);
      offerResults();
    });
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
