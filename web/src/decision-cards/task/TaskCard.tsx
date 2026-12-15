import { CardRecord, DecisionCard } from '../DecisionCard';
import { useDecision } from '../decision-state';
import { type CardAction } from '../card-shortcuts';
import { RECORD_COPY, recordTone, settledKind } from '../record-copy';
import { Info } from 'lucide-react';
import { shortTime, decideCard, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { planClause, type TaskPlan } from './data';
import { TASK_COPY } from './task-copy';
import { TaskLines } from './TaskLines';
import { revokeCapabilities } from '../revoke-capabilities';

export function TaskCard({ card, plan }: { card: PolicyCard; plan: TaskPlan }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const id = `policy-${card.id}`;
  const zone = state.settings.timezone;
  const name = bot!.name;
  const time = shortTime(card.created, zone);
  const pending = card.status === 'pending' && !decision.accepted;

  if (!pending)
    return <TaskRecord card={card} plan={plan} name={name} time={time} decision={decision} />;

  const decide = (choice: 'allow' | 'deny') =>
    void decision.run(
      () =>
        decideCard(card.id, {
          fingerprint: card.fingerprint,
          decision: choice,
          remember: false,
          dwellMs: decision.dwell(),
        }),
      choice === 'allow' ? RECORD_COPY.allowed : RECORD_COPY.denied,
    );
  const actions: CardAction[] = [
    {
      label: TASK_COPY.deny,
      tone: 'secondary',
      disabled: decision.busy,
      onClick: () => decide('deny'),
    },
    {
      label: TASK_COPY.allow,
      tone: 'primary',
      disabled: decision.busy,
      onClick: () => decide('allow'),
    },
  ];
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={TASK_COPY.eyebrow(name)}
      time={time}
      title={TASK_COPY.title(plan.lines.length)}
      crossing
      problem={decision.problem}
      actions={actions}
    >
      {plan.intent && <p className="text-sm">{TASK_COPY.says(name, plan.intent)}</p>}
      {plan.marked && (
        <p data-late className="flex items-start gap-2 text-sm text-foreground/90">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          {TASK_COPY.late(name)}
        </p>
      )}
      <TaskLines lines={plan.lines} bot={name} />
      <p className="text-sm">{TASK_COPY.footer}</p>
    </DecisionCard>
  );
}

function TaskRecord({
  card,
  plan,
  name,
  time,
  decision,
}: {
  card: PolicyCard;
  plan: TaskPlan;
  name: string;
  time: string;
  decision: ReturnType<typeof useDecision>;
}) {
  const id = `policy-${card.id}`;
  const clause = planClause(plan.lines);
  const kind = settledKind(card.status, decision.accepted);
  if (kind === 'denied')
    return (
      <CardRecord
        id={id}
        verb={`${TASK_COPY.declined}:`}
        what={clause}
        time={time}
        tone="declined"
      />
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
  const undone =
    decision.accepted === TASK_COPY.undo ||
    (!plan.live && !plan.taskEnded && card.status !== 'pending');
  if (undone && plan.capabilityIds.length)
    return (
      <CardRecord
        id={id}
        verb={TASK_COPY.tookBack(name, clause)}
        what=""
        time={time}
        tone="declined"
      />
    );
  const undo = plan.live && plan.capabilityIds.length > 0 && (
    <>
      {' · '}
      <button
        type="button"
        disabled={decision.busy}
        onClick={() =>
          void decision.run(() => revokeCapabilities(plan.capabilityIds), TASK_COPY.undo)
        }
        className="underline underline-offset-2 hover:text-foreground disabled:opacity-50"
      >
        {TASK_COPY.undo}
      </button>
    </>
  );
  return (
    <CardRecord
      id={id}
      verb={TASK_COPY.letThem(name, clause)}
      what=""
      after={undo || undefined}
      tone="done"
      detail={decision.problem || undefined}
    />
  );
}
