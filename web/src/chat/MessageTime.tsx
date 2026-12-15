import { cn } from '@/lib';
import type { DateInfo } from '@/data';

export function Time({
  date,
  className,
  id,
}: {
  date: DateInfo | null;
  className?: string;
  id?: string;
}) {
  if (!date) return null;
  return (
    <time
      id={id}
      dateTime={date.iso}
      title={date.full}
      className={cn('tabular text-xs text-muted-foreground', className)}
    >
      {date.time}
    </time>
  );
}
