import { GrantLine } from '../GrantLine';
import { CardRecord } from '../DecisionCard';
import {
  RECORD_COPY,
  recordNamesWhat,
  recordTone,
  settledKind,
  type RecordKind,
} from '../record-copy';
import { TRUST_COPY, type ShellReview } from '@/trust';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ManageLink } from './ShellCardParts';

const short = (command: string) => (command.length > 80 ? `${command.slice(0, 79)}…` : command);
const RAN: Record<string, string> = {
  running: 'running',
  completed: 'finished',
  failed: 'failed',
  needs_review: 'outcome unknown',
  cancelled: 'stopped',
};

type Jobs = ReturnType<typeof useWorkspace>['state']['jobs'];

function ranWords(card: PolicyCard, kind: RecordKind, jobs: Jobs): string {
  const jobId = (card.payload as { jobId?: unknown }).jobId;
  const job =
    (kind === 'allowed' || kind === 'remembered') && typeof jobId === 'string'
      ? jobs.find((j) => j.id === jobId)
      : undefined;
  return job && Object.hasOwn(RAN, job.status) ? ` · ${RAN[job.status]}` : '';
}

function recordWhat(kind: RecordKind, card: PolicyCard, review: ShellReview, jobs: Jobs): string {
  if (!recordNamesWhat(kind)) return '';
  const offer = review.capabilityOffer;
  const subject =
    kind === 'remembered'
      ? short(review.command)
      : offer
        ? TRUST_COPY.crossing(offer)
        : `${short(review.command)} on ${review.computer}`;
  return subject + ranWords(card, kind, jobs);
}

export function ShellRecord({
  card,
  review,
  accepted,
  grantedAt,
}: {
  card: PolicyCard;
  review: ShellReview;
  accepted: Parameters<typeof settledKind>[1];
  grantedAt: number | null | undefined;
}) {
  const { state } = useWorkspace();
  const id = `policy-${card.id}`;
  const time = shortTime(card.created, state.settings.timezone);
  const offer = review.capabilityOffer;
  const kind = settledKind(card.status, accepted, {
    granted: !!review.granted,
    remembered: review.remembered,
  });
  if (!kind) return <CardRecord id={id} verb={card.status} what="" time={time} tone="declined" />;
  if ((kind === 'granted' || review.granted?.revoked) && offer)
    return (
      <GrantLine
        id={id}
        crossing={TRUST_COPY.crossing(offer)}
        expiresAt={review.granted ? review.granted.expiresAt : (grantedAt ?? null)}
        since={card.created ?? Date.now()}
        capabilityIds={review.granted?.capabilityIds ?? []}
        live={review.granted?.live}
        revoked={review.granted?.revoked}
        after={<ManageLink section="trust" />}
      />
    );
  return (
    <CardRecord
      id={id}
      verb={RECORD_COPY[kind]}
      what={recordWhat(kind, card, review, state.jobs)}
      time={time}
      tone={recordTone(kind)}
      after={kind === 'remembered' ? <ManageLink section="permissions" /> : undefined}
    />
  );
}
