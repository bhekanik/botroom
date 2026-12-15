import { CardRecord, DecisionCard } from '../DecisionCard';
import { useDecisionsHeld, type useDecision } from '../decision-state';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { declineEmail } from './gmail-decisions';

export function GmailUnreviewable({
  card,
  pending,
  decision,
}: {
  card: PolicyCard;
  pending: boolean;
  decision: ReturnType<typeof useDecision>;
}) {
  const { bot, state } = useWorkspace();
  const held = useDecisionsHeld();
  const id = `policy-${card.id}`;
  const time = shortTime(card.created, state.settings.timezone);
  if (!bot || !pending)
    return (
      <CardRecord
        id={id}
        verb="Can’t review this email"
        what="The draft is incomplete. Nothing was approved here."
        time={time}
        tone="declined"
      />
    );
  return (
    <DecisionCard
      id={id}
      botId={bot.id}
      eyebrow={`${bot.name} wants to send`}
      time={time}
      title="Can’t review this email"
      problem={decision.problem}
      actions={[
        {
          label: 'Don’t send',
          tone: 'destructive',
          disabled: decision.busy || held,
          onClick: () => void decision.run(() => declineEmail(card, decision), 'Not sent'),
        },
      ]}
    >
      <p>The draft is incomplete. You can decline it and ask for a new draft.</p>
    </DecisionCard>
  );
}
