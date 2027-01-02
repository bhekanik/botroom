import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import {
  extractReplyAfterRun,
  liveTextFromDoc,
  TOOL_TIMEOUT_HANDOFF,
  waitForVoiceTurn,
  type RealtimeVoiceRuntime,
} from './call-context.ts';

export class CallChatUnavailable extends Error {
  constructor(cause?: unknown) {
    super('The lookup could not start. Nothing was checked, posted or changed.', { cause });
    this.name = 'CallChatUnavailable';
  }
}

export type RelayTurnRunner = (
  promptText: string,
  onDeltaText: (fullSoFar: string) => void,
  signal: AbortSignal,
  timeoutMs?: number,
  mode?: 'lookup' | 'act',
) => Promise<string>;

function createCallChatPool(runtime: RealtimeVoiceRuntime, deskChatId: string, account: string) {
  const idle: string[] = [];
  return {
    async take(): Promise<string> {
      for (let chatId = idle.pop(); chatId; chatId = idle.pop())
        if (!runtime.store.run?.(chatId)) return chatId;
      if (!runtime.startVoiceCallChat) throw new CallChatUnavailable();
      try {
        return await runtime.startVoiceCallChat(deskChatId, account, 'Live voice call');
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        runtime.store.log?.(deskChatId, 'fault', `Could not start a live call lookup: ${detail}`);
        throw new CallChatUnavailable(error);
      }
    },
    release(chatId: string): void {
      idle.push(chatId);
    },
  };
}

export function createRelayTurnRunner(options: {
  runtime: RealtimeVoiceRuntime;
  deskChatId: string;
  account: string;
  isClosed: () => boolean;
}): RelayTurnRunner {
  const { runtime, deskChatId, account, isClosed } = options;
  const callChats = createCallChatPool(runtime, deskChatId, account);

  return async function runBotroomTurn(
    promptText,
    onDeltaText,
    signal,
    timeoutMs,
    mode = 'lookup',
  ): Promise<string> {
    const targetChatId = await callChats.take();
    if (signal.aborted || isClosed()) {
      callChats.release(targetChatId);
      return '';
    }
    const requestId = `${mode === 'act' ? 'voice_act_' : 'voice_lookup_'}${randomUUID()}`;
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
      const releaseChat = () => callChats.release(targetChatId);
      void waitPromise.then(releaseChat, releaseChat);
      const outcome = await waitForVoiceTurn(waitPromise, signal, timeoutMs);
      if (outcome === 'aborted') return '';
      if (outcome === 'timeout') return TOOL_TIMEOUT_HANDOFF;
      const after = await runtime.transcript(targetChatId);
      const committed = extractReplyAfterRun(after.entries, admitted.runId ?? accepted.id);
      return committed || 'No final answer was recorded. Report the result as unconfirmed.';
    } finally {
      stopPolling();
      signal.removeEventListener('abort', stopPolling);
    }
  };
}

export async function waitForLiveAction(
  tracked: Promise<string>,
  timeoutMs = 8_000,
  onDeferredResult?: (result: string) => void,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      tracked,
      new Promise<string>((resolve) => {
        timer = setTimeout(() => {
          void tracked
            .then(
              (result) => {
                if (result.trim() && result !== TOOL_TIMEOUT_HANDOFF) onDeferredResult?.(result);
              },
              () =>
                onDeferredResult?.(
                  'The action failed to return a result. Execution is unconfirmed.',
                ),
            )
            .catch(() => {});
          resolve(
            'The action is still pending. Execution is unconfirmed. Say once that you are checking whether it can run and will follow up in chat. Never say it started, was queued, ran or succeeded. Do not retry.',
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
