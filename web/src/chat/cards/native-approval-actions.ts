import { decideApproval, recheckApproval, cancelJob, type Approval } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { dwellMs, RECORD_COPY, type CardAction, type useDecision } from '@/decision-cards';
import { CARD_COPY } from '@/trust';

type Decision = ReturnType<typeof useDecision>;

export function heldWords(approval: Approval) {
  return approval.released
    ? 'Botroom needs to check this action again. An earlier decision may have reached the computer.'
    : "Not run. Botroom couldn't check this action.";
}

export function useNativeApprovalActions({
  approval,
  decision,
  dismissal,
  retryId,
}: {
  approval: Approval;
  decision: Decision;
  dismissal: Decision;
  retryId: string;
}) {
  const { state, refresh } = useWorkspace();
  const id = `approval-${approval.id}`;
  const decide = (choice: 'allow' | 'deny') =>
    void (choice === 'allow' ? decision : dismissal).run(
      () =>
        decideApproval({
          id: approval.id,
          fingerprint: approval.fingerprint,
          decision: choice,
          ...(choice === 'allow' ? { expectedRevision: approval.updated } : {}),
          dwellMs: dwellMs(id),
        }),
      choice === 'allow' ? RECORD_COPY.allowed : RECORD_COPY.denied,
    );
  const retry = () =>
    void decision.run(async () => {
      const receipt = await recheckApproval({
        id: approval.id,
        fingerprint: approval.fingerprint,
        expectedRevision: approval.updated,
        operationId: retryId,
      }).catch((error) => {
        if (approval.released) throw new Error(heldWords(approval));
        throw error;
      });
      if (receipt.status === 'held') {
        await refresh();
        throw new Error(heldWords(approval));
      }
    });
  const cancelTask = () =>
    void dismissal.run(async () => {
      const jobId = state.jobs.find((j) => j.id === approval.jobId)?.id || approval.jobId;
      const result = await cancelJob(jobId);
      if (result?.id !== jobId || !['cancelling', 'cancelled'].includes(result.status))
        throw new Error('The cancellation is not confirmed. Try again.');
    }, RECORD_COPY.cancelled);
  return { decide, retry, cancelTask };
}

export function nativeApprovalActions({
  held,
  lapsed,
  busy,
  dismissing,
  onCancel,
  onDecide,
  onRetry,
}: {
  held: boolean;
  lapsed: boolean;
  busy: boolean;
  dismissing: boolean;
  onCancel: () => void;
  onDecide: (choice: 'allow' | 'deny') => void;
  onRetry: () => void;
}): CardAction[] {
  const blocked = busy || dismissing || lapsed;
  return [
    { label: CARD_COPY.cancelTask, tone: 'quiet', disabled: dismissing, onClick: onCancel },
    {
      label: CARD_COPY.deny,
      tone: 'secondary',
      disabled: dismissing,
      onClick: () => onDecide('deny'),
    },
    held
      ? { label: 'Try again', tone: 'primary', disabled: blocked, onClick: onRetry }
      : {
          label: CARD_COPY.allow,
          tone: 'primary',
          disabled: blocked,
          onClick: () => onDecide('allow'),
        },
  ];
}
