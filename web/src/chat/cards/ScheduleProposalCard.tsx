import {
  arrivalKind,
  decideScheduleProposal,
  describeArrival,
  everyWords,
  shortTime,
  type ScheduleProposal,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { CARD_COPY } from '@/trust';
import { usePanelRoute } from '@/routes';
import { CardRecord, DecisionCard, useDecision, type CardAction } from '@/decision-cards';
import { ManageSchedules } from './ManageSchedules';
import {
  settledProposal,
  upcomingTimes,
  watchEyebrow,
  watchPromise,
} from './schedule-proposal-words';
import { scheduleDescription } from './schedule-words';

function ScheduleRecord({ proposal, approved }: { proposal: ScheduleProposal; approved: boolean }) {
  const { state } = useWorkspace();
  const panel = usePanelRoute();
  return (
    <>
      <CardRecord
        id={`schedule-${proposal.id}`}
        time={shortTime(proposal.created, state.settings.timezone)}
        tone={approved ? 'done' : 'declined'}
        {...settledProposal(proposal, approved, state)}
      />
      {approved && (
        <div className="flex gap-3 pt-0.5 text-sm">
          <span className="w-5 shrink-0" />
          {proposal.spec.type === 'arrival_watch' ? (
            <button
              type="button"
              onClick={() => panel.open('work')}
              className="h-8 rounded-[8px] px-2 text-sm font-medium text-foreground underline-offset-4 transition-colors duration-[120ms] hover:bg-accent hover:underline"
            >
              Open Work
            </button>
          ) : (
            <ManageSchedules />
          )}
        </div>
      )}
    </>
  );
}

function proposalHeading(proposal: ScheduleProposal, expired: boolean, botName: string) {
  if (proposal.spec.type === 'arrival_watch')
    return {
      eyebrow: watchEyebrow(proposal, botName),
      title: `Start this ${arrivalKind(proposal.spec).toLowerCase()}?`,
    };
  return {
    eyebrow: expired ? 'Schedule expired' : CARD_COPY.settingEyebrow(botName),
    title: 'Add this schedule?',
  };
}

function proposalActions(
  watch: boolean,
  expired: boolean,
  busy: boolean,
  decide: (approved: boolean) => void,
): CardAction[] {
  if (expired)
    return [
      {
        label: 'Dismiss',
        tone: 'secondary',
        disabled: busy,
        onClick: () => decide(false),
      },
    ];
  return [
    {
      label: watch ? 'Not now' : CARD_COPY.dontChange,
      tone: 'secondary',
      disabled: busy,
      onClick: () => decide(false),
    },
    {
      label: watch ? 'Start watching' : CARD_COPY.changeIt,
      tone: 'primary',
      disabled: busy,
      onClick: () => decide(true),
    },
  ];
}

function ProposalTerms({ proposal, expired }: { proposal: ScheduleProposal; expired: boolean }) {
  const watch = proposal.spec.type === 'arrival_watch';
  const times = upcomingTimes(proposal, expired);
  return (
    <>
      {watch ? (
        <p className="text-foreground">
          Watch: {describeArrival(proposal.spec)},{' '}
          {everyWords(proposal.spec.everyMinutes).toLowerCase()}.
        </p>
      ) : (
        <>
          <p className="text-foreground">{proposal.prompt}</p>
          <p>{scheduleDescription(proposal.spec)}</p>
        </>
      )}
      {times.length > 0 && <p className="text-sm">Next runs: {times.join(' · ')}</p>}
      <p className="text-sm">
        {watch
          ? watchPromise(proposal)
          : expired
            ? 'This time has already passed. Ask the bot for a new time.'
            : 'delivery' in proposal.spec && proposal.spec.delivery === 'call'
              ? 'Not active until you approve. It uses existing permissions only. Botroom will prepare the reply and ring your iPhone at each scheduled time.'
              : 'Not active until you approve. It uses existing permissions only. Results appear in Botroom; no push or email reminder is sent.'}
      </p>
    </>
  );
}

export function ScheduleCard({ proposal }: { proposal: ScheduleProposal }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`schedule-${proposal.id}`, { recoverOnError: true });
  if (proposal.status !== 'pending' || decision.accepted) {
    const approved = decision.accepted === 'You approved' || proposal.status === 'approved';
    return <ScheduleRecord proposal={proposal} approved={approved} />;
  }
  const watch = proposal.spec.type === 'arrival_watch';
  const expired = !watch && !proposal.occurrences.length;
  const decide = (approved: boolean) =>
    void decision.run(
      () => decideScheduleProposal(proposal.id, approved),
      approved ? 'You approved' : 'You denied',
    );
  return (
    <DecisionCard
      id={`schedule-${proposal.id}`}
      botId={bot!.id}
      {...proposalHeading(proposal, expired, bot!.name)}
      time={shortTime(proposal.created, state.settings.timezone)}
      problem={decision.problem}
      actions={proposalActions(watch, expired, decision.busy, decide)}
    >
      <ProposalTerms proposal={proposal} expired={expired} />
    </DecisionCard>
  );
}
