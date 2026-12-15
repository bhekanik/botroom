import { useDecision } from '../decision-state';
import type { ShellReview } from '@/trust';
import { useState } from 'react';
import type { PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { decidePolicyCard, grantPolicyCard } from './card-decisions';
import { shellActions } from './shell-actions';
import { shellStanding } from './shell-standing';
import { ShellPendingCard } from './ShellPendingCard';
import { ShellRecord } from './ShellRecord';
import { useCardGrant } from './use-card-grant';

export function ShellApprovalCard({ card, review }: { card: PolicyCard; review: ShellReview }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const [grantedAt, setGrantedAt] = useState<number | null | undefined>(undefined);
  const { owner, offer, canRemember, canGrant } = shellStanding(state, bot, review);
  const pending = card.status === 'pending' && !decision.accepted;
  const { open: granting, onOpenChange: setGranting } = useCardGrant(
    card,
    offer,
    canGrant,
    pending,
  );

  if (!pending)
    return (
      <ShellRecord card={card} review={review} accepted={decision.accepted} grantedAt={grantedAt} />
    );

  const actions = owner
    ? shellActions({
        offer,
        canGrant,
        rememberFor: canRemember ? bot!.name : null,
        busy: decision.busy,
        onDecide: (choice, remember) => decidePolicyCard(card, decision, choice, remember),
        onGrant: () => setGranting(true),
      })
    : [];
  return (
    <ShellPendingCard
      card={card}
      review={review}
      owner={owner}
      canGrant={canGrant}
      actions={actions}
      decision={decision}
      granting={granting}
      onGrantingChange={setGranting}
      onGrant={(expiry, scope) =>
        grantPolicyCard(card, decision, expiry, scope, (expiresAt) => {
          setGrantedAt(expiresAt);
          setGranting(false);
        })
      }
    />
  );
}
