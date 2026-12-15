import { useDecision } from '../decision-state';
import type { ToolReview } from '@/trust';
import { useState } from 'react';
import { useWorkspace } from '@/workspace-context';
import { ownsBot } from '@/sharing';
import type { PolicyCard } from '@/data';
import { gmailMessage } from './gmail-draft';
import { GmailPendingCard } from './GmailPendingCard';
import { GmailRecord } from './GmailRecord';
import { GmailUnreviewable } from './GmailUnreviewable';
import type { Draft } from './message-view';
import { useCardGrant } from './use-card-grant';
import { useEmailRevision } from './use-email-revision';

export function GmailApprovalCard({ card, review }: { card: PolicyCard; review: ToolReview }) {
  const { bot, state } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState(false);
  const [grantedAt, setGrantedAt] = useState<number | null | undefined>(undefined);
  const email = useEmailRevision(card, decision);
  const message = gmailMessage(review.args);
  const pending = card.status === 'pending' && !decision.accepted;
  const offer = review.capabilityOffer;
  const canGrant = !!offer && offer.expiries.length > 0 && !!bot && ownsBot(state, bot);
  const { open: granting, onOpenChange: setGranting } = useCardGrant(
    card,
    offer,
    canGrant,
    pending,
  );

  if (!bot || !message)
    return <GmailUnreviewable card={card} pending={pending} decision={decision} />;
  if (!pending && !email.revision)
    return (
      <GmailRecord
        card={card}
        review={review}
        subject={message.subject}
        accepted={decision.accepted}
        grantedAt={grantedAt}
      />
    );
  return (
    <GmailPendingCard
      card={card}
      review={review}
      message={message}
      decision={decision}
      pending={pending}
      canGrant={canGrant}
      draft={draft}
      onDraftChange={setDraft}
      asking={asking}
      onAskingChange={setAsking}
      email={email}
      granting={granting}
      onGrantingChange={setGranting}
      onGrantedAt={setGrantedAt}
    />
  );
}
