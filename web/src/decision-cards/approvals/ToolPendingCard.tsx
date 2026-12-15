import { DecisionCard, ExactBlock } from '../DecisionCard';
import { type useDecision } from '../decision-state';
import { pretty } from '../pretty';
import {
  CARD_COPY,
  TRUST_COPY,
  plainReason,
  GrantSheet,
  type ExpiryChoice,
  type GrantScope,
  type ToolReview,
} from '@/trust';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { BoundaryNote } from './BoundaryNote';
import { toolActions } from './tool-actions';
import { toolBoundary, toolFooter, toolHeading, toolProvenanceLine } from './tool-card-words';
import { WriteFields } from './WriteFields';

function ToolCall({ review, zone }: { review: ToolReview; zone: string | undefined }) {
  if (review.write) return <WriteFields args={review.args} zone={zone} />;
  return (
    <ExactBlock>
      <span data-tool-call>{`${review.tool} ${pretty(review.args)}`}</span>
    </ExactBlock>
  );
}

function Reason({ reason }: { reason: ToolReview['reason'] }) {
  if (!reason) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium text-foreground/90">{CARD_COPY.why}</p>
      <p className="text-sm">{plainReason(reason)}</p>
    </div>
  );
}

export function ToolPendingCard({
  card,
  review,
  canGrant,
  decision,
  granting,
  onGrantingChange,
  onDecide,
  onGrant,
}: {
  card: PolicyCard;
  review: ToolReview;
  canGrant: boolean;
  decision: ReturnType<typeof useDecision>;
  granting: boolean;
  onGrantingChange: (open: boolean) => void;
  onDecide: (choice: 'allow' | 'deny') => void;
  onGrant: (expiry: ExpiryChoice, scope: GrantScope) => void;
}) {
  const { state, bot } = useWorkspace();
  const zone = state.settings.timezone;
  const offer = review.capabilityOffer;
  const actions = toolActions({
    grantOnly: !!review.grantOnly,
    canGrant,
    busy: decision.busy,
    onDecide,
    onGrant: () => onGrantingChange(true),
  });
  return (
    <>
      <DecisionCard
        id={`policy-${card.id}`}
        botId={bot!.id}
        {...toolHeading(bot!.name, review)}
        time={shortTime(card.created, zone)}
        request={{ instruction: 'Review the proposed action, then choose whether to allow it.' }}
        crossing
        problem={granting ? undefined : decision.problem}
        actions={actions}
        preview={
          offer ? (
            <p className="text-sm text-muted-foreground">{TRUST_COPY.preview(offer)}</p>
          ) : undefined
        }
      >
        {offer && (
          <p className="text-base text-foreground/90" data-crossing-leaves>
            {TRUST_COPY.leaves(offer)}
          </p>
        )}
        <p className="text-sm" data-crossing-sources>
          {toolProvenanceLine(review)}
        </p>
        <ToolCall review={review} zone={zone ?? undefined} />
        <BoundaryNote line={toolBoundary(state, bot, review)} />
        <Reason reason={review.reason} />
        <p className="text-xs">{toolFooter(review, card.deadline, zone)}</p>
      </DecisionCard>
      {offer && canGrant && (
        <GrantSheet
          open={granting}
          onOpenChange={onGrantingChange}
          bot={bot!.name}
          crossing={review.grant ?? TRUST_COPY.sink(offer)}
          to={TRUST_COPY.destination(offer)}
          data={TRUST_COPY.dataClass(offer.dataClass)}
          expiries={offer.expiries}
          defaultExpiry={offer.expiry}
          busy={decision.busy}
          problem={granting ? decision.problem : undefined}
          onGrant={onGrant}
        />
      )}
    </>
  );
}
