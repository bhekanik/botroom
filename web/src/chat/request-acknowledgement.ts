import type { WorkspaceState } from '@/data';
import { liveAskHere, liveText, textOf } from '@/transcript';

export const ACKNOWLEDGEMENT_GRACE_MS = 250;

export function wakeAt(times: number[], wake: () => void): () => void {
  const now = Date.now();
  const timers = times.filter((at) => at > now).map((at) => setTimeout(wake, at - now));
  return () => {
    for (const timer of timers) clearTimeout(timer);
  };
}

export function shouldAcknowledge(
  state: WorkspaceState,
  chatId: string | null,
  now: number,
): boolean {
  const chat = state.chats.find((item) => item.id === chatId);
  const runId = chat?.acknowledgement?.runId;
  if (
    !chat ||
    !runId ||
    runId !== chat.lastRunId ||
    !chat.busy ||
    chat.lastRunStatus !== 'running' ||
    chat.runStarted === null ||
    chat.runDeadline === null ||
    now < chat.runStarted + ACKNOWLEDGEMENT_GRACE_MS ||
    now >= chat.runDeadline ||
    liveText(state.view).trim() ||
    liveAskHere(state, chat.id)
  )
    return false;
  const entries = state.view?.entries ?? [];
  const start = entries.findLastIndex(
    (entry) => entry.kind === 'botroom.input' && entry.data?.runId === runId,
  );
  if (start < 0) return false;
  return !entries
    .slice(start + 1)
    .some((entry) =>
      (entry.model ?? []).some(
        (message) =>
          message.role === 'assistant' &&
          (message.errorMessage || (!message.quiet && textOf(message.content).trim())),
      ),
    );
}
