import { useState } from 'react';
import { List, ChartColumn } from 'lucide-react';
import { cn } from '@/lib';
import { VIEW_LABEL, type Usage, type View } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { DailyList } from './DailyList';
import { Legend, SpendChart } from './SpendChart';
import { Card } from './UsageCard';

export function DayByDay({ usage }: { usage: Usage }) {
  const { narrow } = useWorkspace();
  const [view, setView] = useState<View>('money');
  const [table, setTable] = useState(false);
  const asList = narrow || table;
  return (
    <section aria-label="Day by day" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="text-sm font-medium text-muted-foreground">Day by day</h3>
        <div className="flex items-center gap-1">
          <ToggleGroup
            aria-label="Show"
            value={[view]}
            onValueChange={(next: unknown[]) => {
              const value = next[0];
              if (value === 'money' || value === 'tokens' || value === 'time') setView(value);
            }}
            className="rounded-[8px] bg-muted/55 p-0.5 dark:bg-muted/60"
            spacing={0}
          >
            {(['money', 'tokens', 'time'] as const).map((item) => (
              <ToggleGroupItem
                key={item}
                value={item}
                size="sm"
                className="h-7 rounded-[6px]! px-2.5 text-sm text-muted-foreground data-[pressed]:bg-popover data-[pressed]:text-foreground data-[pressed]:shadow-xs"
              >
                {VIEW_LABEL[item]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {!narrow && (
            <button
              type="button"
              aria-pressed={table}
              aria-label={table ? 'Show as chart' : 'Show as table'}
              title={table ? 'Show as chart' : 'Show as table'}
              onClick={() => setTable((value) => !value)}
              className="flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
            >
              {table ? (
                <ChartColumn className="size-4" strokeWidth={1.75} />
              ) : (
                <List className="size-4" strokeWidth={1.75} />
              )}
            </button>
          )}
        </div>
      </div>
      <Card className={cn('flex flex-col gap-3', asList ? 'px-4 py-2' : 'px-4 pt-4 pb-2')}>
        <div className={cn(asList && 'pt-2')}>
          <Legend usage={usage} view={view} />
        </div>
        {asList ? (
          <DailyList usage={usage} view={view} />
        ) : (
          <SpendChart usage={usage} view={view} />
        )}
      </Card>
    </section>
  );
}
