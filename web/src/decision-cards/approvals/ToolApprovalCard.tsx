import { useDecision } from '../decision-state';
import type { ToolReview } from '@/trust';
import { useState } from 'react';
import type { PolicyCard } from '@/data';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { decidePolicyCard, grantPolicyCard } from './card-decisions';
import { GmailApprovalCard } from './GmailApprovalCard';
import { ToolPendingCard } from './ToolPendingCard';
import { ToolRecord } from './ToolRecord';
import { useCardGrant } from './use-card-grant';

export function ToolApprovalCard({ card, review }: { card: PolicyCard; review: ToolReview }) {
  if (review.write && review.tool === 'gmail_send')
    return <GmailApprovalCard key={card.id} card={card} review={review} />;
  return <OtherToolApprovalCard card={card} review={review} />;
}

function OtherToolApprovalCard({ card, review }: { card: PolicyCard; review: ToolReview }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const [grantedAt, setGrantedAt] = useState<number | null | undefined>(undefined);
  const offer = review.capabilityOffer;
  const canGrant = !!offer && offer.expiries.length > 0 && !!bot && ownsBot(state, bot);
  const pending = card.status === 'pending' && !decision.accepted;
  const { open: granting, onOpenChange: setGranting } = useCardGrant(
    card,
    offer,
    canGrant,
    pending,
  );

  if (!pending)
    return (
      <ToolRecord card={card} review={review} accepted={decision.accepted} grantedAt={grantedAt} />
    );

  return (
    <ToolPendingCard
      card={card}
      review={review}
      canGrant={canGrant}
      decision={decision}
      granting={granting}
      onGrantingChange={setGranting}
      onDecide={(choice) => decidePolicyCard(card, decision, choice)}
      onGrant={(expiry, scope) =>
        grantPolicyCard(card, decision, expiry, scope, (expiresAt) => {
          setGrantedAt(expiresAt);
          setGranting(false);
        })
      }
    />
  );
}
