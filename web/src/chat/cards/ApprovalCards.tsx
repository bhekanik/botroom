import { useState, type ComponentProps } from 'react';
import { shortTime, type Approval } from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  CardRecord,
  DecisionCard,
  useDecision,
  RECORD_COPY,
  recordNamesWhat,
  recordTone,
  settledKind,
  botIntent,
} from '@/decision-cards';
import { plainAction } from './approval-words';
import { nativeReview, CARD_COPY, intentTitle } from '@/trust';
import { CancelTaskDialog } from '../CancelTaskDialog';
import { useLapsed } from './PolicyCardView';
import { ApprovalExact, ReviewedApproval, UnreviewedApproval } from './NativeApprovalBody';
import { nativeApprovalActions, useNativeApprovalActions } from './native-approval-actions';
export { PolicyCardView } from './PolicyCardView';
export { Field } from './ApprovalField';
export { PreferenceRecord } from './PreferenceRecord';

export function ApprovalCard({ approval }: { approval: Approval }) {
  return (
    <NativeApprovalCard
      key={`${approval.id}:${approval.fingerprint}:${approval.updated}:${approval.payload.deadline}`}
      approval={approval}
    />
  );
}

function settledDetail(approval: Approval) {
  if (approval.status === 'invalidated') return 'Cannot resume this action.';
  return approval.acknowledged
    ? 'Decision received by the original computer.'
    : 'Decision saved; waiting for the original computer.';
}

function SettledApproval({ approval, accepted }: { approval: Approval; accepted: string | null }) {
  const { state } = useWorkspace();
  const kind = settledKind(approval.status, accepted);
  return (
    <CardRecord
      id={`approval-${approval.id}`}
      verb={kind ? RECORD_COPY[kind] : approval.status}
      what={!kind || recordNamesWhat(kind) ? plainAction(approval) : ''}
      time={shortTime(approval.created, state.settings.timezone)}
      tone={kind ? recordTone(kind) : 'declined'}
      detail={settledDetail(approval)}
    />
  );
}

function NativeApprovalCard({ approval }: { approval: Approval }) {
  const decision = useDecision(`approval-${approval.id}:${approval.updated}`);
  const dismissal = useDecision(`approval-${approval.id}:dismiss`);
  const accepted = decision.accepted ?? dismissal.accepted;
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [retryId] = useState(() => crypto.randomUUID());
  const lapsed = useLapsed(approval.payload.deadline, approval.status === 'pending');
  const actions = useNativeApprovalActions({ approval, decision, dismissal, retryId });
  if (approval.status !== 'pending' || accepted)
    return <SettledApproval approval={approval} accepted={accepted} />;
  return (
    <>
      <PendingApproval
        approval={approval}
        lapsed={lapsed}
        busy={decision.busy}
        dismissing={dismissal.busy}
        problem={dismissal.problem || decision.problem}
        onCancel={() => setConfirmCancel(true)}
        onDecide={actions.decide}
        onRetry={actions.retry}
      />
      <ApprovalCancelDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        onConfirm={actions.cancelTask}
      />
    </>
  );
}

function ApprovalCancelDialog(props: Omit<ComponentProps<typeof CancelTaskDialog>, 'botName'>) {
  const { bot } = useWorkspace();
  return <CancelTaskDialog {...props} botName={bot!.name} />;
}

function PendingApproval({
  approval,
  lapsed,
  busy,
  dismissing,
  problem,
  onCancel,
  onDecide,
  onRetry,
}: {
  approval: Approval;
  lapsed: boolean;
  busy: boolean;
  dismissing: boolean;
  problem: string;
  onCancel: () => void;
  onDecide: (choice: 'allow' | 'deny') => void;
  onRetry: () => void;
}) {
  const { state, bot } = useWorkspace();
  const worker = state.workers.find((w) => w.id === approval.workerId);
  const computer = worker?.name || 'your computer';
  const review = nativeReview(approval);
  const held = !!approval.checkError || !review;
  const intent = intentTitle(botIntent(approval.payload.details));
  const waiting = { approval, computer, held, lapsed };
  return (
    <DecisionCard
      id={`approval-${approval.id}`}
      botId={bot!.id}
      eyebrow={CARD_COPY.nativeEyebrow(bot!.name)}
      time={shortTime(approval.created, state.settings.timezone)}
      title={intent ?? CARD_COPY.nativeTitle(computer)}
      exact={<ApprovalExact approval={approval} session={!review} />}
      problem={problem}
      actions={
        worker
          ? nativeApprovalActions({ held, lapsed, busy, dismissing, onCancel, onDecide, onRetry })
          : []
      }
    >
      {review ? (
        <ReviewedApproval {...waiting} review={review} intent={intent} owner={!!worker} />
      ) : (
        <UnreviewedApproval {...waiting} workerName={worker?.name} owner={!!worker} />
      )}
    </DecisionCard>
  );
}
