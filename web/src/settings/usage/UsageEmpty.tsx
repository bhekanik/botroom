import { ChartColumn } from 'lucide-react';
import { monthLabel, type Usage } from '@/data';
import { Card } from '@/components/ui/card';
import { WorkspaceLine } from './WorkspaceLine';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

export function UsageEmpty({ usage }: { usage: Usage }) {
  const isCurrent = usage.month === usage.currentMonth;
  return (
    <div className="flex flex-col gap-2">
      <Card variant="muted" size="none">
        <Empty className="gap-1.5 py-10">
          <ChartColumn
            aria-hidden
            className="mb-1 size-5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <EmptyTitle>
            {isCurrent ? 'No costs yet this month' : `No costs in ${monthLabel(usage.month)}`}
          </EmptyTitle>
          <EmptyDescription>
            Conversations, dreaming, coding agents and computer time show here as they happen,
            priced or counted against your subscriptions.
          </EmptyDescription>
        </Empty>
      </Card>
      <WorkspaceLine usage={usage} />
    </div>
  );
}
