import type { Approval } from '@/data';
import { ExactBlock, pretty, approvalCommand, CommandExplanation } from '@/decision-cards';
import { CARD_COPY, boundaryLine, plainFlag, plainReason, type nativeReview } from '@/trust';
import { heldWords } from './native-approval-actions';

type Review = NonNullable<ReturnType<typeof nativeReview>>;
type Waiting = { approval: Approval; computer: string; held: boolean; lapsed: boolean };

function ShellCommand({ command }: { command: string | null | undefined }) {
  if (!command) return null;
  return (
    <>
      <CommandExplanation command={command} />
      <ExactBlock>
        <span data-shell-command>{command}</span>
      </ExactBlock>
    </>
  );
}

function WaitingNotes({ approval, computer, held, lapsed }: Waiting) {
  return (
    <>
      <p className="text-sm" data-boundary>
        {boundaryLine('native', computer)}
      </p>
      {held && <p role="status">{heldWords(approval)}</p>}
      {lapsed && <p role="status">This action expired. Cancel the task to stop waiting.</p>}
    </>
  );
}

export function ReviewedApproval({
  review,
  intent,
  owner,
  ...waiting
}: Waiting & { review: Review; intent: string | null | undefined; owner: boolean }) {
  return (
    <>
      {intent && <p className="text-sm">On {waiting.computer}</p>}
      <ShellCommand command={review.command || approvalCommand(waiting.approval.payload.details)} />
      <WaitingNotes {...waiting} />
      <p className="text-sm font-medium text-foreground/90">{CARD_COPY.why}</p>
      {review.flagged.length ? (
        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
          {review.flagged.map((item) => (
            <li key={item}>{plainFlag(item)}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{plainReason(review.reason)}</p>
      )}
      {!owner && <p className="text-sm">{CARD_COPY.ownerOnly}</p>}
    </>
  );
}

export function UnreviewedApproval({
  workerName,
  owner,
  ...waiting
}: Waiting & { workerName: string | undefined; owner: boolean }) {
  const { payload } = waiting.approval;
  return (
    <>
      <ShellCommand command={approvalCommand(payload.details)} />
      <p>
        {workerName || 'The original computer'} · {payload.workspaceId} · {payload.engine}
      </p>
      <WaitingNotes {...waiting} />
      <p className="text-sm">Only this task is waiting. Other work can continue.</p>
      {!owner && <p className="text-sm">{CARD_COPY.ownerOnly}</p>}
    </>
  );
}

export function ApprovalExact({ approval, session }: { approval: Approval; session: boolean }) {
  const { payload } = approval;
  return (
    <>
      <ExactBlock>{pretty(payload.details)}</ExactBlock>
      {session && (
        <p className="mt-2 text-xs text-muted-foreground">
          Session {payload.sessionId} · valid until{' '}
          {payload.deadline ? new Date(payload.deadline).toLocaleString() : 'unknown'}
        </p>
      )}
    </>
  );
}
