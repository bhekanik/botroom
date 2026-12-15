import { useEffect, useState } from 'react';
import { Face } from '@/workspace-context';
import type { WorkspaceState } from '@/data';
import { ACKNOWLEDGEMENT_GRACE_MS, shouldAcknowledge, wakeAt } from './request-acknowledgement';

export function useRequestAcknowledgement(
  state: WorkspaceState,
  chatId: string | null,
  unavailable: boolean,
): string | null {
  const [, tick] = useState(0);
  const chat = state.chats.find((item) => item.id === chatId);
  const start = chat?.runStarted;
  const deadline = chat?.runDeadline;
  const runId = chat?.acknowledgement?.runId;
  useEffect(() => {
    if (unavailable || !runId || start == null || deadline == null) return;
    return wakeAt([start + ACKNOWLEDGEMENT_GRACE_MS, deadline], () => tick((n) => n + 1));
  }, [unavailable, runId, start, deadline]);
  if (unavailable || !shouldAcknowledge(state, chatId, Date.now())) return null;
  const receipt = chat?.acknowledgement;
  return receipt?.plan ? `Plan: ${receipt.plan}` : (receipt?.text ?? null);
}

export function RequestAcknowledgement({ botId, text }: { botId: string; text: string }) {
  return (
    <div
      data-request-acknowledgement
      aria-hidden="true"
      className="flex gap-3 pt-4 text-body text-muted-foreground"
    >
      <div className="w-5 shrink-0 pt-[2px]">
        <Face botId={botId} size={20} decorative />
      </div>
      <p>{text}</p>
    </div>
  );
}
