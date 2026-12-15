import { Link } from '@tanstack/react-router';
import { decideConstraintProposal, shortTime, type ConstraintProposal } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { CardRecord, DecisionCard, useDecision } from '@/decision-cards';

const KIND: Readonly<Record<string, string>> = {
  do_not: 'Something not to do',
  always: 'Something to always do',
  context: 'Background to keep in mind',
};

const ruleKind = (kind: string) => KIND[kind] ?? 'A rule';

export function ConstraintProposalCard({ proposal }: { proposal: ConstraintProposal }) {
  const { state, bot, chat } = useWorkspace();
  const id = `constraint-${proposal.id}`;
  const decision = useDecision(id, { recoverOnError: true });
  const zone = state.settings.timezone;
  const pending = proposal.status === 'pending' && !decision.accepted;
  if (!pending) {
    const kept = decision.accepted === 'Kept' || proposal.status === 'active';
    return (
      <CardRecord
        id={id}
        verb={kept ? 'You kept a rule' : 'You dropped a rule'}
        what={proposal.text}
        time={shortTime(proposal.decided ?? proposal.created, zone)}
        tone={kept ? 'done' : 'declined'}
        detail={
          kept ? 'It applies from now on. Ask the bot to forget it to stop.' : 'Nothing was saved.'
        }
      />
    );
  }
  const decide = (keep: boolean) =>
    void decision.run(
      () => decideConstraintProposal(proposal.id, chat!.id, keep),
      keep ? 'Kept' : 'Dropped',
    );
  const message = proposal.message;
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={`Rule for ${bot!.name}`}
      time={shortTime(proposal.created, zone)}
      title="Keep this rule?"
      problem={decision.problem}
      actions={[
        {
          label: 'Drop',
          tone: 'secondary',
          disabled: decision.busy || !chat,
          onClick: () => decide(false),
        },
        {
          label: 'Keep rule',
          tone: 'primary',
          disabled: decision.busy || !chat,
          onClick: () => decide(true),
        },
      ]}
    >
      <p className="text-foreground">“{proposal.text}”</p>
      <p className="text-sm">{ruleKind(proposal.kind)}</p>
      {proposal.quote ? (
        <p className="text-sm text-muted-foreground">You said: “{proposal.quote}”</p>
      ) : null}
      <p className="text-sm">
        The overnight memory review proposed it from{' '}
        {message ? (
          <Link
            to="/b/$botId/c/$chatId"
            params={{ botId: bot!.id, chatId: message.chatId }}
            search={(prev) => ({ ...prev, card: undefined, at: `entry-${message.entryId}` })}
            className="text-foreground underline underline-offset-2"
          >
            this message
          </Link>
        ) : (
          'a message that is no longer in this conversation'
        )}
        . It does nothing until you keep it.
      </p>
    </DecisionCard>
  );
}
