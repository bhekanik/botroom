import { useState } from 'react';
import { CalendarClock, CircleDollarSign, Flag, Monitor } from 'lucide-react';
import {
  actOnGoal,
  decideCard,
  errorMessage,
  panelSnapshot,
  shortTime,
  type PolicyCard,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { CardRecord, DecisionCard } from '../DecisionCard';
import { useDecision } from '../decision-state';
import { type CardAction } from '../card-shortcuts';
import { RECORD_COPY, recordTone, settledKind } from '../record-copy';
import { cn } from '@/lib';
import { dollars, GOAL_END_DAYS, GOAL_SPEND_MICROS, type GoalPlan, type TaskPlan } from './data';
import { TaskLines } from './TaskLines';
import { endedGoalWords, GOAL_COPY, goalDay } from './goal-copy';

const DAY_MS = 86_400_000;

function Choice({
  icon: Icon,
  label,
  value,
  choices,
  onChoose,
}: {
  icon: typeof Flag;
  label: string;
  value: string;
  choices: { key: number; label: string }[];
  onChoose: (key: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-start gap-3 py-2">
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-base">
          <span className="text-muted-foreground">{label}</span>
          <span className="tabular font-medium text-foreground">{value}</span>
          {!open && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {GOAL_COPY.change}
            </button>
          )}
        </p>
        {open && (
          <div role="radiogroup" aria-label={label} className="mt-2 flex flex-wrap gap-2">
            {choices.map((choice) => (
              <button
                key={choice.key}
                type="button"
                role="radio"
                aria-checked={choice.label === value}
                onClick={() => {
                  onChoose(choice.key);
                  setOpen(false);
                }}
                className={cn(
                  'tabular h-8 rounded-full border px-3 text-sm',
                  choice.label === value
                    ? 'border-foreground/70 bg-accent font-medium text-foreground'
                    : 'border-input text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {choice.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function GoalActions({ goal }: { goal: GoalPlan }) {
  const { refresh } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const act = async (action: 'stop' | 'raise') => {
    if (busy) return;
    setBusy(true);
    setFailed('');
    try {
      await actOnGoal(goal.workItemId, action);
      await refresh();
    } catch (error) {
      setFailed(errorMessage(error, GOAL_COPY.failed));
    } finally {
      setBusy(false);
    }
  };
  const link = (label: string, action: 'stop' | 'raise') => (
    <button
      type="button"
      disabled={busy}
      onClick={() => void act(action)}
      className="underline underline-offset-2 hover:text-foreground disabled:opacity-50"
    >
      {label}
    </button>
  );
  return (
    <>
      {goal.state === 'limit' && (
        <>
          {' · '}
          {link(GOAL_COPY.more, 'raise')}
        </>
      )}
      {' · '}
      {link(GOAL_COPY.stop, 'stop')}
      {failed && (
        <span role="alert" className="block text-destructive">
          {failed}
        </span>
      )}
    </>
  );
}

export function GoalCard({
  card,
  plan,
  goal,
}: {
  card: PolicyCard;
  plan: TaskPlan;
  goal: GoalPlan;
}) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const [chosenDays, setDays] = useState<number>();
  const [chosenSpend, setSpend] = useState<number>();
  const days = chosenDays ?? goal.endsInDays;
  const spend = chosenSpend ?? goal.spendLimitMicros;
  const id = `policy-${card.id}`;
  const zone = state.settings.timezone;
  const name = bot!.name;
  const time = shortTime(card.created, zone);
  const pending = card.status === 'pending' && !decision.accepted;

  if (!pending)
    return (
      <GoalRecord card={card} goal={goal} name={name} zone={zone} time={time} decision={decision} />
    );

  const decide = (choice: 'allow' | 'deny') =>
    void decision.run(
      () =>
        decideCard(card.id, {
          fingerprint: card.fingerprint,
          decision: choice,
          dwellMs: decision.dwell(),
          ...(choice === 'allow' ? { goal: { endsInDays: days, spendLimitMicros: spend } } : {}),
        }),
      choice === 'allow' ? RECORD_COPY.allowed : RECORD_COPY.denied,
    );
  const actions: CardAction[] = [
    {
      label: GOAL_COPY.deny,
      tone: 'secondary',
      disabled: decision.busy,
      onClick: () => decide('deny'),
    },
    {
      label: GOAL_COPY.allow,
      tone: 'primary',
      disabled: decision.busy,
      onClick: () => decide('allow'),
    },
  ];
  const endLabel = (n: number) => `${goalDay(Date.now() + n * DAY_MS, zone)} · ${n} days`;
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={GOAL_COPY.eyebrow(name)}
      time={time}
      title={GOAL_COPY.title}
      crossing
      problem={decision.problem}
      actions={actions}
    >
      {plan.intent && <p className="text-sm">{GOAL_COPY.says(name, plan.intent)}</p>}
      {goal.doneWhen && (
        <p className="flex items-start gap-3 pt-1 text-sm text-foreground/90">
          <Flag
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <span>{GOAL_COPY.doneWhen(goal.doneWhen)}</span>
        </p>
      )}
      {plan.lines.length > 0 && (
        <>
          <p className="pt-2 text-sm font-medium text-foreground">{GOAL_COPY.needs}</p>
          <TaskLines lines={plan.lines} bot={name} />
        </>
      )}
      <div className="divide-y divide-border/60 border-t border-border/60">
        <Choice
          icon={CalendarClock}
          label={GOAL_COPY.until}
          value={endLabel(days)}
          choices={GOAL_END_DAYS.map((n) => ({ key: n, label: endLabel(n) }))}
          onChoose={setDays}
        />
        <Choice
          icon={CircleDollarSign}
          label={GOAL_COPY.spend}
          value={dollars(spend)}
          choices={GOAL_SPEND_MICROS.map((n) => ({ key: n, label: dollars(n) }))}
          onChoose={setSpend}
        />
        <p className="flex items-start gap-3 py-2 text-sm">
          <Monitor
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <span>{GOAL_COPY.never(name)}</span>
        </p>
      </div>
      <p className="text-sm">{GOAL_COPY.footer}</p>
    </DecisionCard>
  );
}

function GoalRecord({
  card,
  goal,
  name,
  time,
  zone,
  decision,
}: {
  card: PolicyCard;
  goal: GoalPlan;
  name: string;
  time: string;
  zone: string | null;
  decision: ReturnType<typeof useDecision>;
}) {
  const id = `policy-${card.id}`;
  const title = `the ${goal.title.replace(/^./, (c) => c.toLowerCase())}`;
  const kind = settledKind(card.status, decision.accepted);
  if (kind === 'denied')
    return (
      <CardRecord id={id} verb={GOAL_COPY.declined(name)} what="" time={time} tone="declined" />
    );
  if (kind !== 'allowed' && kind !== 'granted')
    return (
      <CardRecord
        id={id}
        verb={kind ? RECORD_COPY[kind] : card.status}
        what=""
        time={time}
        tone={kind ? recordTone(kind) : 'declined'}
      />
    );
  if (goal.state === 'ended')
    return (
      <CardRecord
        id={id}
        verb={endedGoalWords(goal.endReason, name, title)}
        what=""
        tone={goal.endReason === 'done' ? 'done' : 'declined'}
      />
    );
  const until = goalDay(
    goal.endsAt ?? (card.created ?? Date.now()) + goal.endsInDays * DAY_MS,
    zone,
  );
  return (
    <CardRecord
      id={id}
      verb={GOAL_COPY.working(name, title, until, dollars(goal.spendLimitMicros))}
      what=""
      tone="done"
      after={<GoalActions goal={goal} />}
      detail={decision.problem || undefined}
    />
  );
}

export function GoalNoticeRow({ workItemId, text }: { workItemId: string; text: string }) {
  const { state } = useWorkspace();
  const item = panelSnapshot(state).work.find((row) => row.id === workItemId);
  const goal = item?.goal;
  const live: GoalPlan | null =
    goal && goal.state !== 'ended'
      ? {
          workItemId,
          title: item.title,
          doneWhen: item.doneWhen,
          endsInDays: 7,
          spendLimitMicros: goal.spendLimitMicros ?? 0,
          endsAt: goal.endsAt ?? null,
          state: goal.state,
          spentMicros: goal.spentMicros ?? 0,
          endReason: goal.endReason ?? null,
        }
      : null;
  return (
    <div className="mt-3 flex min-h-8 items-start gap-3 rounded-[10px] py-1 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <CircleDollarSign aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span className="text-foreground/90">{text}</span>
        {live && <GoalActions goal={live} />}
      </p>
    </div>
  );
}
