import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import {
  extractReplyAfterRun,
  liveTextFromDoc,
  TOOL_TIMEOUT_HANDOFF,
  waitForVoiceTurn,
  type RealtimeVoiceRuntime,
} from './call-context.ts';
import { isImmediateActionRequest } from './background-lookups.ts';

export function createRelayTurnRunner(options: {
  runtime: RealtimeVoiceRuntime;
  deskChatId: string;
  account: string;
  isClosed: () => boolean;
}) {
  const { runtime, deskChatId, account, isClosed } = options;
  let callChatId: string | null = null;
  let callChatPromise: Promise<string> | null = null;

  const ensureCallChatId = async (): Promise<string> => {
    if (callChatId) return callChatId;
    if (!runtime.startVoiceCallChat) return deskChatId;
    if (!callChatPromise) {
      callChatPromise = runtime
        .startVoiceCallChat(deskChatId, account, 'Live voice call')
        .then((id) => {
          callChatId = id;
          return id;
        })
        .catch(() => deskChatId);
    }
    return callChatPromise;
  };

  return async function runBotroomTurn(
    promptText: string,
    onDeltaText: (fullSoFar: string) => void,
    signal: AbortSignal,
    timeoutMs?: number,
    mode?: 'lookup' | 'act',
  ): Promise<string> {
    const targetChatId = await ensureCallChatId();
    const effectiveMode = mode ?? (isImmediateActionRequest(promptText) ? 'act' : 'lookup');
    const requestId =
      effectiveMode === 'act' ? `voice_act_${randomUUID()}` : `voice_lookup_${randomUUID()}`;
    let latestLive = '';
    const pollLive = async () => {
      if (signal.aborted || isClosed()) return;
      try {
        const val = await runtime.monitor(targetChatId);
        const text = liveTextFromDoc(val.docs?.['pi.live']);
        if (
          text &&
          (!latestLive || (text.startsWith(latestLive) && text.length > latestLive.length))
        ) {
          latestLive = text;
          onDeltaText(text);
        }
      } catch {}
    };
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    };
    signal.addEventListener('abort', stopPolling, { once: true });

    try {
      const admitted: { runId?: string } = {};
      const accepted = await runtime.submit(targetChatId, promptText, requestId, null, {
        source: 'owner',
        words: 'person',
        account,
        onAdmitted: (native) => {
          if (native.kind === 'run' && native.runId) admitted.runId = native.runId;
        },
      });
      if (!signal.aborted && !isClosed()) {
        pollTimer = setInterval(() => {
          void pollLive();
        }, 120);
      }
      const waitPromise = Promise.resolve(accepted.wait(BACKGROUND_CONTEXT));
      const outcome = await waitForVoiceTurn(waitPromise, signal, timeoutMs);
      if (outcome === 'aborted') return '';
      if (outcome === 'timeout') {
        void waitPromise.catch(() => {});
        return TOOL_TIMEOUT_HANDOFF;
      }
      const after = await runtime.transcript(targetChatId);
      const committed = extractReplyAfterRun(after.entries, admitted.runId ?? accepted.id);
      return committed || latestLive || 'Done.';
    } finally {
      stopPolling();
      signal.removeEventListener('abort', stopPolling);
    }
  };
}
