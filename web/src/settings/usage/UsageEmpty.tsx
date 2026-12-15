import { ChartColumn } from 'lucide-react';
import { monthLabel, type Usage } from '@/data';
import { Card } from './UsageCard';
import { WorkspaceLine } from './WorkspaceLine';

export function Empty({ usage }: { usage: Usage }) {
  const isCurrent = usage.month === usage.currentMonth;
  return (
    <div className="flex flex-col gap-2">
      <Card className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
        <ChartColumn aria-hidden className="mb-1 size-5 text-muted-foreground" strokeWidth={1.75} />
        <p className="text-base font-medium">
          {isCurrent ? 'No costs yet this month' : `No costs in ${monthLabel(usage.month)}`}
        </p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Conversations, dreaming, coding agents and computer time show here as they happen, priced
          or counted against your subscriptions.
        </p>
      </Card>
      <WorkspaceLine usage={usage} />
    </div>
  );
}
