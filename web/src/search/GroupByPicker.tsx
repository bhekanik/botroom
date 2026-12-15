import { cn } from '@/lib';
import { GROUP_BY, type GroupBy } from './search-params';

const GROUP_LABEL = { bot: 'Bot', kind: 'Kind', date: 'Date' } satisfies Record<GroupBy, string>;

export function GroupByPicker({ by, onPick }: { by: GroupBy; onPick: (by: GroupBy) => void }) {
  return (
    <span role="group" aria-label="Group by" className="flex items-center gap-2">
      Group by
      <span className="flex rounded-full border border-border p-0.5 text-sm">
        {GROUP_BY.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={by === option}
            onClick={() => onPick(option)}
            className={cn(
              'rounded-full px-2.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              by === option
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {GROUP_LABEL[option]}
          </button>
        ))}
      </span>
    </span>
  );
}
