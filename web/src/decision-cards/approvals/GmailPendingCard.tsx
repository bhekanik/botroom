import { DecisionCard } from '../DecisionCard';
import { useDecisionsHeld, type useDecision } from '../decision-state';
import { GrantSheet, TRUST_COPY, type ToolReview } from '@/trust';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { gmailActions } from './gmail-actions';
import { answerEmail, grantEmail } from './gmail-decisions';
import { reviewGmailDraft } from './gmail-draft';
import { GmailReviewBody } from './GmailReviewBody';
import { draftOf, type Draft, type OutgoingMessage } from './message-view';
import { SendCardMenu } from './SendCardMenu';
import type { useEmailRevision } from './use-email-revision';

export function GmailPendingCard({
  card,
  review,
  message,
  decision,
  pending,
  canGrant,
  draft,
  onDraftChange,
  asking,
  onAskingChange,
  email,
  granting,
  onGrantingChange,
  onGrantedAt,
}: {
  card: PolicyCard;
  review: ToolReview;
  message: OutgoingMessage;
  decision: ReturnType<typeof useDecision>;
  pending: boolean;
  canGrant: boolean;
  draft: Draft | null;
  onDraftChange: (draft: Draft | null) => void;
  asking: boolean;
  onAskingChange: (asking: boolean) => void;
  email: ReturnType<typeof useEmailRevision>;
  granting: boolean;
  onGrantingChange: (open: boolean) => void;
  onGrantedAt: (expiresAt: number | null) => void;
}) {
  const { bot, state } = useWorkspace();
  const held = useDecisionsHeld();
  const offer = review.capabilityOffer;
  const { revision, requested, requestRevision, dismissRevision } = email;
  const edited = draft ? reviewGmailDraft(message, draft) : null;
  const disabled = decision.busy || held || !!revision;
  const actions = gmailActions({
    revision,
    requested,
    edited,
    asking,
    busy: decision.busy,
    disabled,
    onRetry: requestRevision,
    onDismissRevision: dismissRevision,
    onAnswer: (choice) => answerEmail(card, decision, choice, edited),
    onEdit: () => {
      onAskingChange(false);
      onDraftChange(draftOf(message));
    },
    onCancelEdit: () => onDraftChange(null),
  });
  const menu =
    pending && !draft && !disabled ? (
      <SendCardMenu
        bot={bot!.name}
        to={offer ? TRUST_COPY.destination(offer) : ''}
        onAsk={() => onAskingChange(true)}
        {...(canGrant ? { onGrant: () => onGrantingChange(true) } : {})}
      />
    ) : undefined;
  return (
    <>
      <DecisionCard
        id={`policy-${card.id}`}
        botId={bot!.id}
        eyebrow={`${bot!.name} wants to send`}
        time={shortTime(card.created, state.settings.timezone)}
        title={draft ? 'Edit the email' : 'Send 1 email'}
        crossing
        problem={granting ? undefined : decision.problem}
        actions={actions}
        menu={menu}
      >
        <GmailReviewBody
          card={card}
          review={review}
          message={message}
          edited={edited}
          asking={asking}
          revision={revision}
          requested={requested}
          busy={decision.busy}
          onDraftChange={onDraftChange}
          onRevise={(note) => {
            if (!disabled) requestRevision(note);
          }}
          onCancelAsk={() => onAskingChange(false)}
        />
      </DecisionCard>
      {offer && canGrant && (
        <GrantSheet
          open={granting}
          onOpenChange={onGrantingChange}
          bot={bot!.name}
          crossing={TRUST_COPY.sink(offer)}
          to={TRUST_COPY.destination(offer)}
          data={TRUST_COPY.dataClass(offer.dataClass)}
          expiries={offer.expiries}
          defaultExpiry={offer.expiry}
          busy={decision.busy}
          problem={granting ? decision.problem : undefined}
          onGrant={(expiry, scope) =>
            grantEmail(card, decision, expiry, scope, (expiresAt) => {
              onGrantedAt(expiresAt);
              onGrantingChange(false);
            })
          }
        />
      )}
    </>
  );
}
