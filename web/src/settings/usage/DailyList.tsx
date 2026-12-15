import { cn } from '@/lib';
import {
  SOURCE_LABEL,
  dayLabel,
  dayTotal,
  dayValues,
  formatValue,
  monthLabel,
  type Usage,
  type View,
} from '@/data';
import './usage.css';

export function DailyList({ usage, view }: { usage: Usage; view: View }) {
  const days = usage.daily
    .map((row) => ({ row, total: dayTotal(row, view) }))
    .filter((day) => day.total > 0)
    .reverse();
  const max = Math.max(0, ...days.map((day) => day.total));
  if (!days.length) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No {view === 'money' ? 'spend' : view === 'tokens' ? 'tokens' : 'computer time'} in{' '}
        {monthLabel(usage.month)}
      </p>
    );
  }
  return (
    <ol aria-label={`Each day in ${monthLabel(usage.month)}`} className="flex flex-col">
      {days.map(({ row, total }) => {
        const parts = dayValues(row, view).filter((part) => part.value > 0);
        return (
          <li key={row.day} className="flex flex-col gap-1 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm">{dayLabel(row.day)}</span>
              <span className="tabular text-sm font-medium">{formatValue(total, view)}</span>
            </div>
            <div aria-hidden className="flex h-1.5 w-full gap-0.5">
              <div className="flex h-full gap-0.5" style={{ width: `${(total / max) * 100}%` }}>
                {parts.map((part) => (
                  <span
                    key={part.source}
                    className={cn('h-full min-w-1 rounded-full', `viz-bg-${part.source}`)}
                    style={{ flexGrow: part.value, flexBasis: 0 }}
                  />
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {parts
                .map((part) => `${SOURCE_LABEL[part.source]} ${formatValue(part.value, view)}`)
                .join(' · ')}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
