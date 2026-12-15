import { formatDuration, formatMicros, formatTokens, monthLabel, type Usage } from '@/data';
import { Help } from '@/forms';

export function WorkspaceLine({ usage }: { usage: Usage }) {
  if (!usage.workspace || usage.workspace.events + usage.workspace.moneyMicros === 0) return null;
  const isCurrent = usage.month === usage.currentMonth;
  return (
    <Help>
      Everyone in the workspace
      {isCurrent ? ' this month' : ` in ${monthLabel(usage.month, 'short')}`}:{' '}
      <span className="tabular text-foreground/85">
        {formatMicros(usage.workspace.moneyMicros)}
      </span>{' '}
      ·{' '}
      <span className="tabular text-foreground/85">
        {formatTokens(usage.workspace.tokens)} tokens
      </span>{' '}
      ·{' '}
      <span className="tabular text-foreground/85">
        {formatDuration(usage.workspace.computerSeconds)}
      </span>{' '}
      of computer time.
    </Help>
  );
}
