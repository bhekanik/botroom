import { Clock, Eye } from 'lucide-react';
import { shortTime, type ActiveWatchView, type UpcomingWakeView } from '@/data';
import { Row } from '@/forms';

export function UpcomingWakesList({
  wakes,
  watches,
  timezone,
}: {
  wakes: readonly UpcomingWakeView[];
  watches: readonly ActiveWatchView[];
  timezone: string | null;
}) {
  if (!wakes.length && !watches.length) return null;
  return (
    <>
      {wakes.map((wake) => (
        <Row
          key={wake.id}
          label={
            <span className="inline-flex items-center gap-1.5">
              <Clock aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>{wake.title}</span>
            </span>
          }
          help={`Self-scheduled wake · ${shortTime(wake.nextActionAt, timezone)}`}
        />
      ))}
      {watches.map((watch) => (
        <Row
          key={watch.id}
          label={
            <span className="inline-flex items-center gap-1.5">
              <Eye aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
              <span>{watch.label}</span>
            </span>
          }
          help={
            watch.kind === 'url'
              ? 'Page watch · wakes only when this page changes'
              : 'Event watch · wakes only when a matching item arrives'
          }
        />
      ))}
    </>
  );
}
