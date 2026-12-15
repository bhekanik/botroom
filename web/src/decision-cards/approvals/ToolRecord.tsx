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

function recordWhat(kind: RecordKind, review: ToolReview): string {
  if (!recordNamesWhat(kind)) return '';
  return review.write && review.title ? review.title : toolCrossing(review);
}

export function ToolRecord({
  card,
  review,
  accepted,
  grantedAt,
}: {
  card: PolicyCard;
  review: ToolReview;
  accepted: Parameters<typeof settledKind>[1];
  grantedAt: number | null | undefined;
}) {
  const { state } = useWorkspace();
  const id = `policy-${card.id}`;
  const time = shortTime(card.created, state.settings.timezone);
  const kind = settledKind(card.status, accepted, { granted: !!review.granted });
  if (!kind) return <CardRecord id={id} verb={card.status} what="" time={time} tone="declined" />;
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
      verb={RECORD_COPY[kind]}
      what={recordWhat(kind, review)}
      time={time}
      tone={recordTone(kind)}
      detail={
        review.outcome && review.outcome !== 'done'
          ? TOOL_COPY.writeOutcome[review.outcome]
          : undefined
      }
    />
  );
}
