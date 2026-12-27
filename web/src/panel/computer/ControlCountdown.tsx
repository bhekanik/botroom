import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { cn } from '@/lib';

const WARN_WINDOW_MS = 120_000;

export function ControlCountdown({ expiresAt }: { expiresAt: number | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const remaining = Math.max(0, expiresAt - now);
  if (remaining > WARN_WINDOW_MS) return null;
  const seconds = Math.ceil(remaining / 1000);
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const label = mins > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : `${secs}s`;
  const urgent = remaining <= 60_000;
  const milestone =
    seconds === 0
      ? 'Returning control to the bot.'
      : urgent
        ? 'Less than one minute until control returns automatically.'
        : '';
  return (
    <>
      <span
        aria-live="off"
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular',
          urgent
            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
            : 'bg-muted text-muted-foreground',
        )}
      >
        <Clock3 aria-hidden className="size-3" strokeWidth={2} />
        {seconds === 0 ? 'Returning control…' : `Idle timeout in ${label}`}
      </span>
      {milestone && (
        <span role="status" aria-live="polite" className="sr-only">
          {milestone}
        </span>
      )}
    </>
  );
}
