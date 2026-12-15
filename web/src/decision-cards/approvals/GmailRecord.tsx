import { GrantLine } from '../GrantLine';
import { CardRecord } from '../DecisionCard';
import {
  RECORD_COPY,
  recordNamesWhat,
  recordTone,
  settledKind,
  type RecordKind,
} from '../record-copy';
import { TOOL_COPY, type ToolReview } from '@/trust';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ManageLink } from './ShellCardParts';
import { toolCrossing } from './tool-card-words';

function sentVerb(card: PolicyCard, review: ToolReview, kind: RecordKind | null): string {
  if (review.outcome === 'done') return 'Sent';
  if (kind === 'allowed') return 'Approved to send';
  if (kind === 'denied') return 'Not sent';
  if (kind) return RECORD_COPY[kind];
  return card.status;
}

export function GmailRecord({
  card,
  review,
  subject,
  accepted,
  grantedAt,
}: {
  card: PolicyCard;
  review: ToolReview;
  subject: string;
  accepted: Parameters<typeof settledKind>[1];
  grantedAt?: number | null | undefined;
}) {
  const { state } = useWorkspace();
  const id = `policy-${card.id}`;
  const kind = settledKind(card.status, accepted, { granted: !!review.granted });
  if (kind === 'granted' || review.granted?.revoked)
    return (
      <GrantLine
        id={id}
        crossing={toolCrossing(review)}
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
      verb={sentVerb(card, review, kind)}
      what={!kind || recordNamesWhat(kind) ? subject : ''}
      time={shortTime(card.created, state.settings.timezone)}
      tone={kind ? recordTone(kind) : 'declined'}
      detail={
        review.outcome && review.outcome !== 'done'
          ? TOOL_COPY.writeOutcome[review.outcome]
          : undefined
      }
    />
  );
}
