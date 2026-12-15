import { useId, useState, type FormEvent } from 'react';
import { CircleAlert, OctagonX } from 'lucide-react';
import { cn } from '@/lib';
import { formatMicros, parseLimit, type Budget, type Overall, type Usage } from '@/data';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RemoveLimitDialog } from './RemoveLimitDialog';
import {
  Group,
  Help,
  InlineError,
  Row,
  destructiveButton,
  fieldClass,
  focusOnMount,
  primaryButton,
  quietButton,
} from '@/forms';
import type { useAction } from '@/forms';
import { useSettingsNavigation } from '@/routes';

type Action = ReturnType<typeof useAction>;
type LimitSource = 'openrouter' | 'cloud_computer' | 'speech' | 'web_search' | 'overall';
type Limit = Overall & { source: string };
export type CostChange =
  | { kind: 'budget'; body: { source: Budget['source'] | 'overall'; monthlyUsd: number | null } }
  | { kind: 'fixed'; body: { name: string; monthlyUsd: number } }
  | { kind: 'remove-fixed'; id: string };
type Apply = (change: CostChange) => Promise<void>;

const BUDGET_LABEL: Record<LimitSource, string> = {
  openrouter: 'OpenRouter',
  cloud_computer: 'Cloud computers',
  speech: 'Voice',
  web_search: 'Web search',
  overall: 'All paid services',
};
const REMOVE_NAME: Record<LimitSource, string> = {
  openrouter: 'OpenRouter',
  cloud_computer: 'cloud computers',
  speech: 'Voice',
  web_search: 'web search',
  overall: 'overall',
};
const REMOVE_WHAT: Record<LimitSource, string> = {
  openrouter: 'Paid work',
  cloud_computer: 'New cloud computers',
  speech: 'Dictation and premium voices',
  web_search: 'Web searches',
  overall: 'Paid work across all services',
};
const STOPS: Record<LimitSource, string> = {
  openrouter: 'paid runs',
  cloud_computer: 'cloud computers',
  speech: 'dictation and premium voices (the browser voice is free and keeps working)',
  web_search: 'web searches (bots answer from what they already know)',
  overall: 'paid runs, voice, web searches and cloud computers',
};
const FIELD_LABEL: Record<LimitSource, string> = { ...BUDGET_LABEL, overall: 'Overall' };
const knownSource = (source: string): source is LimitSource => Object.hasOwn(BUDGET_LABEL, source);
const sourceText = (labels: Record<LimitSource, string>, source: string, fallback: string) =>
  knownSource(source) ? labels[source] : fallback;

export function Meter({
  spent,
  cap,
  state,
  label,
}: {
  spent: number;
  cap: number;
  state: Budget['state'];
  label: string;
}) {
  const share = cap > 0 ? Math.min(1, spent / cap) : 0;
  return (
    <div
      className={cn(
        'relative h-1 w-full overflow-hidden rounded-full',
        state === 'reached'
          ? 'bg-destructive/20'
          : state === 'warning'
            ? 'bg-[#fab219]/25'
            : 'bg-foreground/10',
      )}
    >
      <meter
        className="sr-only"
        aria-label={label}
        min={0}
        max={cap}
        value={Math.min(spent, cap)}
        aria-valuetext={`${formatMicros(spent)} of ${formatMicros(cap)}`}
      />
      <div
        aria-hidden
        className={cn(
          'h-full rounded-full',
          state === 'reached'
            ? 'bg-destructive'
            : state === 'warning'
              ? 'bg-[#fab219]'
              : 'bg-foreground/45',
        )}
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

export function BudgetStatus({ state }: { state: Budget['state'] }) {
  if (state === 'ok') return null;
  const Icon = state === 'reached' ? OctagonX : CircleAlert;
  return (
    <span
      className={cn(
        'flex items-center gap-1 text-xs',
        state === 'reached' ? 'text-destructive' : 'text-foreground/80',
      )}
    >
      <Icon
        aria-hidden
        className={cn('size-3.5', state === 'warning' && 'text-[#c98500] dark:text-[#fab219]')}
        strokeWidth={2}
      />
      {state === 'reached' ? 'Limit reached' : 'Over 80%'}
    </span>
  );
}

function BudgetRow({ budget, action, apply }: { budget: Limit; action: Action; apply: Apply }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const fieldId = useId();
  const label = sourceText(BUDGET_LABEL, budget.source, 'Other service');
  const cap = budget.capMicros;
  const save = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseLimit(value);
    if ('problem' in parsed) {
      setProblem(parsed.problem);
      return;
    }
    setProblem(null);
    void action
      .run(`budget:${budget.source}`, () =>
        apply({ kind: 'budget', body: { source: budget.source, monthlyUsd: parsed.usd } }),
      )
      .then((saved) => {
        if (saved) setEditing(false);
      });
  };
  const help =
    cap === null
      ? `${formatMicros(budget.spentMicros)} this month · no limit`
      : budget.state === 'reached'
        ? `${formatMicros(budget.spentMicros)} of ${formatMicros(cap)}. New ${sourceText(STOPS, budget.source, 'paid work')} stop until next month or a higher limit.`
        : `${formatMicros(budget.spentMicros)} of ${formatMicros(cap)} this month`;
  return (
    <div className="flex flex-col">
      <Row
        label={
          <span className="flex items-center gap-2">
            {label}
            <BudgetStatus state={budget.state} />
          </span>
        }
        help={help}
      >
        {!editing && (
          <>
            {cap !== null && (
              <button
                type="button"
                className={quietButton}
                disabled={!!action.pending}
                onClick={() => setRemoving(true)}
              >
                Remove
              </button>
            )}
            <button
              type="button"
              className={quietButton}
              disabled={!!action.pending}
              onClick={() => {
                setValue(cap === null ? '' : (cap / 1_000_000).toFixed(2));
                setProblem(null);
                setEditing(true);
              }}
            >
              {cap === null ? 'Set limit' : 'Change'}
            </button>
          </>
        )}
      </Row>
      {cap !== null && !editing && (
        <div className="px-4 pb-3">
          <Meter
            spent={budget.spentMicros}
            cap={cap}
            state={budget.state}
            label={`${label} this month`}
          />
        </div>
      )}
      {cap !== null && (
        <RemoveLimitDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Remove the ${sourceText(REMOVE_NAME, budget.source, 'service')} monthly limit?`}
          what={sourceText(REMOVE_WHAT, budget.source, 'Paid work')}
          capMicros={cap}
          onRemove={() =>
            void action.run(`budget:${budget.source}`, () =>
              apply({ kind: 'budget', body: { source: budget.source, monthlyUsd: null } }),
            )
          }
        />
      )}
      {editing && (
        <form onSubmit={save} className="flex flex-col gap-2 px-4 pb-3">
          <label htmlFor={fieldId} className="text-sm text-muted-foreground">
            {sourceText(FIELD_LABEL, budget.source, 'Service')} monthly limit in US dollars
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={fieldId}
              inputMode="decimal"
              autoComplete="off"
              placeholder="20.00"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={problem ? true : undefined}
              className={fieldClass}
              autoFocus
            />
            <div className="flex shrink-0 gap-2">
              <button
                type="submit"
                className={cn(primaryButton, 'h-9')}
                disabled={!!action.pending || !value.trim()}
              >
                Save
              </button>
              <button
                type="button"
                className={cn(quietButton, 'h-9')}
                onClick={() => {
                  setEditing(false);
                  setProblem(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

function FixedForm({
  action,
  apply,
  onDone,
}: {
  action: Action;
  apply: Apply;
  onDone: () => void;
}) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const nameId = useId(),
    amountId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setProblem('Name the cost, like “Server”.');
      return;
    }
    const parsed = parseLimit(amount);
    if ('problem' in parsed) {
      setProblem(parsed.problem.replace('remove the limit', 'leave it out'));
      return;
    }
    setProblem(null);
    void action
      .run('fixed', () =>
        apply({ kind: 'fixed', body: { name: name.trim(), monthlyUsd: parsed.usd } }),
      )
      .then((saved) => {
        if (saved) onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor={nameId} className="text-sm text-muted-foreground">
            Name
          </label>
          <input
            id={nameId}
            maxLength={60}
            autoComplete="off"
            placeholder="Server"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={fieldClass}
            ref={focusOnMount}
          />
        </div>
        <div className="flex flex-col gap-1 sm:w-36">
          <label htmlFor={amountId} className="text-sm text-muted-foreground">
            Each month (USD)
          </label>
          <input
            id={amountId}
            inputMode="decimal"
            autoComplete="off"
            placeholder="12.00"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-invalid={problem ? true : undefined}
            className={fieldClass}
          />
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={!!action.pending}>
          {action.pending === 'fixed' ? 'Adding…' : 'Add cost'}
        </button>
        <button type="button" className={quietButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function OpenModels() {
  const settings = useSettingsNavigation();
  return (
    <button type="button" className={quietButton} onClick={() => settings.show('models')}>
      Open Models
    </button>
  );
}

export function Budgets({ usage, action, apply }: { usage: Usage; action: Action; apply: Apply }) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Group title="Overall monthly limit">
          <BudgetRow
            budget={{ ...usage.overall, source: 'overall' }}
            action={action}
            apply={apply}
          />
        </Group>
        <Help>
          Every pay-per-use service together, on top of each one’s own limit. Paid work stops when
          either has no room. Subscriptions and fixed costs don’t count.
        </Help>
      </div>
      <div className="flex flex-col gap-2">
        <Group title="Limits per service">
          {usage.budgets.length ? (
            usage.budgets.map((budget) => (
              <BudgetRow key={budget.source} budget={budget} action={action} apply={apply} />
            ))
          ) : (
            <Row
              label={<span className="text-muted-foreground">Nothing pay-per-use is set up</span>}
              help="Add an OpenRouter key in Models, and limits appear here."
            >
              <OpenModels />
            </Row>
          )}
        </Group>
        {usage.budgets.length > 0 && (
          <Help>
            Over 80% shows a warning; at 100% new paid work stops before it starts. Subscriptions
            are never limited here.
          </Help>
        )}
      </div>
      {usage.owner && (
        <div className="flex flex-col gap-2">
          <Group
            title="Fixed costs"
            action={
              !adding ? (
                <button
                  type="button"
                  className="h-7 rounded-[8px] px-2 text-sm font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
                  onClick={() => setAdding(true)}
                >
                  Add
                </button>
              ) : undefined
            }
          >
            {usage.fixed.map((item) => (
              <Row
                key={item.id}
                label={item.name}
                help={`${formatMicros(item.monthlyMicros)} a month`}
              >
                <button
                  type="button"
                  className={destructiveButton}
                  disabled={!!action.pending}
                  onClick={() => setRemoving({ id: item.id, name: item.name })}
                >
                  Remove
                </button>
              </Row>
            ))}
            {!usage.fixed.length && !adding && (
              <Row
                label={<span className="text-muted-foreground">No fixed costs</span>}
                help="A server, a domain or anything else you pay monthly."
              />
            )}
            {adding && <FixedForm action={action} apply={apply} onDone={() => setAdding(false)} />}
          </Group>
          <Help>
            Counted from the day you add it, spread evenly over each day of the month. Only you see
            these.
          </Help>
        </div>
      )}
      <InlineError message={action.error} />
      <AlertDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop counting {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops from today. The days it already ran stay in past months.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (target)
                  void action.run('remove', () => apply({ kind: 'remove-fixed', id: target.id }));
              }}
            >
              Stop counting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
