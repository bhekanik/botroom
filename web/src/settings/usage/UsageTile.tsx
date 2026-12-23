import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { comparedText, delta, type Usage } from '@/data';
import { Card } from '@/components/ui/card';

export function Delta({
  current,
  previous,
  usage,
}: {
  current: number;
  previous: number;
  usage: Usage;
}) {
  const change = delta(current, previous);
  if (!change)
    return <span className="text-xs text-muted-foreground">Nothing last month either</span>;
  const Icon = change.direction === 'up' ? ArrowUp : change.direction === 'down' ? ArrowDown : null;
  return (
    <span className="flex min-w-0 items-center gap-1 truncate whitespace-nowrap text-xs text-muted-foreground">
      {Icon && <Icon aria-hidden className="size-3 shrink-0" strokeWidth={2} />}
      <span className="sr-only">
        {change.direction === 'up' ? 'Up' : change.direction === 'down' ? 'Down' : ''}
      </span>
      <span className="tabular text-foreground/85">{change.label}</span>{' '}
      {change.direction === 'new' ? 'since last month' : comparedText(usage)}
    </span>
  );
}

export function Tile({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: ReactNode;
}) {
  return (
    <Card variant="muted" size="none" className="min-w-0 gap-1.5 p-4">
      <h4 className="text-sm text-muted-foreground">{label}</h4>
      <p className="truncate text-2xl font-semibold">{value}</p>
      {children}
    </Card>
  );
}
