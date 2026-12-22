import { useMemo, useSyncExternalStore } from 'react';
import {
  answerSettingCard,
  cancelSettingCard,
  decideScheduleChange,
  enableSchedule,
  shortTime,
  drafts,
  type ReminderRequest,
  type ScheduleChange,
  type SettingCard,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ManageSchedules } from './ManageSchedules';
import { CARD_COPY } from '@/trust';
import { CardRecord, DecisionCard, useDecision } from '@/decision-cards';
import { changeLine, scheduleDescription } from './schedule-words';
import { TimezonePicker } from './TimezonePicker';
import { timezoneChoices } from './timezone-choices';

function settledSettingDetail(card: SettingCard) {
  if (card.status !== 'answered') return 'No setting changed and no reminder was prepared.';
  if (card.scheduleId) return 'Your requested reminder is scheduled.';
  return card.proposalId ? 'The reminder is still awaiting approval.' : '';
}

function SettingRecord({ card }: { card: SettingCard }) {
  const { state } = useWorkspace();
  const answered = card.status === 'answered';
  return (
    <CardRecord
      id={`setting-${card.id}`}
      verb={answered ? 'Timezone saved' : 'Setting change cancelled'}
      what={answered ? (card.timezone ?? '') : ''}
      time={shortTime(card.created, state.settings.timezone)}
      tone={answered ? 'done' : 'declined'}
      detail={settledSettingDetail(card)}
    />
  );
}

function continuationWords(card: SettingCard) {
  if (card.reminderRequestId)
    return 'Saving also schedules the reminder you already asked for. No second approval is needed.';
  return card.schedule
    ? 'Saving prepares this reminder’s approval card here. It does not activate a reminder.'
    : 'This changes no computer or account permissions.';
}

export function SettingCardView({ card }: { card: SettingCard }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`setting-${card.id}`);
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  const { zones, initial } = useMemo(() => timezoneChoices(card), [card]);
  const key = `setting:${card.id}`;
  const value = drafts.has(key) ? drafts.get(key) : initial;
  if (card.status !== 'pending') return <SettingRecord card={card} />;
  const submit = () => {
    if (!value) {
      decision.setProblem('Choose a timezone.');
      return;
    }
    void decision.run(async () => {
      await answerSettingCard(card.chatId, card.id, { timezone: value });
      drafts.delete(key);
    });
  };
  return (
    <DecisionCard
      id={`setting-${card.id}`}
      botId={bot!.id}
      form
      onSubmit={submit}
      eyebrow={`${bot!.name} needs a setting`}
      time={shortTime(card.created, state.settings.timezone)}
      title="Choose a workspace timezone"
      problem={decision.problem}
      actions={[
        {
          label: 'Cancel',
          tone: 'secondary',
          disabled: decision.busy,
          onClick: () => void decision.run(() => cancelSettingCard(card.chatId, card.id)),
        },
        {
          label: card.schedule ? 'Save & continue' : 'Save timezone',
          tone: 'primary',
          type: 'submit',
          disabled: decision.busy,
          onClick: submit,
        },
      ]}
    >
      {card.schedule && (
        <p className="text-foreground">
          {card.schedule.prompt} · Daily at {card.schedule.time}
        </p>
      )}
      <p>
        Saving changes the workspace timezone for future daily requests. Existing schedules and
        approvals keep their reviewed timezone.
        {card.currentTimezone ? ` Currently ${card.currentTimezone}.` : ''}
      </p>
      <TimezonePicker
        id={`timezone-${card.id}`}
        zones={zones}
        value={value}
        onChange={(zone) => drafts.set(key, zone)}
      />
      <p className="text-sm">{continuationWords(card)}</p>
    </DecisionCard>
  );
}

export function ReminderCard({ request }: { request: ReminderRequest }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`reminder-${request.runId}`, { recoverOnError: true });
  const schedule = request.schedule!;
  const reminder = request.kind !== 'schedule';
  const noun = reminder ? 'Reminder' : 'Schedule';
  const next = schedule.nextDue
    ? new Date(schedule.nextDue).toLocaleString(undefined, {
        timeZone:
          schedule.spec.type === 'daily' ? (schedule.spec.timezone ?? undefined) : undefined,
        timeZoneName: 'short',
      })
    : '';
  return (
    <div id={`reminder-${request.runId}`} className="mt-3 flex gap-3 text-sm">
      <span className="w-5 shrink-0" />
      <div className="min-w-0 flex-1 rounded-[14px] border border-border px-4 py-3 shadow-card">
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground/90">
            {schedule.enabled ? `${noun} saved` : `${noun} paused`}
          </span>{' '}
          · from your request
          {request.created ? ` · ${shortTime(request.created, state.settings.timezone)}` : ''}
        </p>
        <p className="mt-1 text-base text-foreground">{request.body}</p>
        <p className="mt-0.5 text-muted-foreground">
          {scheduleDescription(schedule.spec)}
          {schedule.enabled && next ? ` · next ${next}` : ''}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {schedule.enabled
            ? 'Active. Your request authorized it; no second approval is needed.'
            : `Paused. Resume it here or in ${bot?.name ?? 'this bot'}’s Schedules.`}{' '}
          {reminder && 'Messages appear in Botroom only. Reminder deliveries can’t run tools.'}
        </p>
        {decision.problem && (
          <p role="alert" className="mt-1 text-destructive">
            {decision.problem}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={decision.busy}
            onClick={() => void decision.run(() => enableSchedule(schedule.id, !schedule.enabled))}
            className="h-8 rounded-[8px] border border-input px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50"
          >
            {schedule.enabled
              ? `Undo / Pause ${noun.toLowerCase()}`
              : `Resume ${noun.toLowerCase()}`}
          </button>
          <ManageSchedules />
        </div>
      </div>
    </div>
  );
}

function countWords(proposal: ScheduleChange) {
  return proposal.changes.length === 1
    ? 'a schedule change'
    : `${proposal.changes.length} schedule changes`;
}

function changeOutcome(proposal: ScheduleChange, accepted: string | null) {
  const count = countWords(proposal);
  if (accepted === 'You approved' || proposal.status === 'applied')
    return {
      verb: `You approved ${count}`,
      tone: 'done' as const,
      detail: 'Applied. Change them again in that bot’s Details.',
    };
  if (proposal.status === 'stale')
    return {
      verb: `${count[0]!.toUpperCase()}${count.slice(1)} couldn’t apply`,
      tone: 'declined' as const,
      detail: 'A schedule changed after this was proposed, so nothing was changed.',
    };
  return {
    verb: `You declined ${count}`,
    tone: 'declined' as const,
    detail: 'Nothing was changed.',
  };
}

function ChangeList({
  changes,
  zone,
}: {
  changes: ScheduleChange['changes'];
  zone: string | null;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {changes.map((change) => {
        const line = changeLine(change, zone);
        return (
          <li key={change.scheduleId} className="flex flex-col gap-0.5">
            <span className="text-foreground">
              <span className="font-medium">{line.verb}</span> · {line.what}
            </span>
            {line.detail && <span className="text-sm">{line.detail}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function ScheduleChangeCard({ proposal }: { proposal: ScheduleChange }) {
  const { state, bot, openBot } = useWorkspace();
  const decision = useDecision(`schedule-change-${proposal.id}`, { recoverOnError: true });
  const id = `schedule-change-${proposal.id}`;
  const zone = state.settings.timezone;
  const target = state.bots.find((b) => b.id === proposal.botId)?.name ?? 'another bot';
  if (proposal.status !== 'pending' || decision.accepted) {
    const applied = decision.accepted === 'You approved' || proposal.status === 'applied';
    const sameBot = bot?.id === proposal.botId;
    return (
      <CardRecord
        id={id}
        what={`${target}’s schedules`}
        time={shortTime(proposal.created, zone)}
        {...changeOutcome(proposal, decision.accepted)}
        after={
          applied ? (
            sameBot ? (
              <ManageSchedules />
            ) : (
              <button
                type="button"
                onClick={() => openBot(proposal.botId)}
                className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Open {target}
              </button>
            )
          ) : undefined
        }
      />
    );
  }
  const decide = (approved: boolean) =>
    void decision.run(
      () => decideScheduleChange(proposal.id, approved),
      approved ? 'You approved' : 'You declined',
    );
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={CARD_COPY.settingEyebrow(bot!.name)}
      time={shortTime(proposal.created, zone)}
      title={`Change ${target}’s schedules?`}
      problem={decision.problem}
      actions={
        proposal.canDecide
          ? [
              {
                label: CARD_COPY.dontChange,
                tone: 'secondary',
                disabled: decision.busy,
                onClick: () => decide(false),
              },
              {
                label: CARD_COPY.changeIt,
                tone: 'primary',
                disabled: decision.busy,
                onClick: () => decide(true),
              },
            ]
          : []
      }
    >
      <ChangeList changes={proposal.changes} zone={zone} />
      {proposal.note && <p className="text-sm">{proposal.note}</p>}
      <p className="text-sm">
        {proposal.canDecide
          ? 'Nothing changes until you apply. They all apply together, or none do.'
          : 'Waiting for the person these schedules run as.'}
      </p>
    </DecisionCard>
  );
}
