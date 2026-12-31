import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, MessageSquareText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LiveCallTurn } from './voice-mode-store';

const FOLLOW_DISTANCE_PX = 24;

function formatElapsed(startedAt: number, now: number): string {
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function CallElapsedBadge({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return (
    <span
      data-call-timer
      className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums"
    >
      {formatElapsed(startedAt, now)}
    </span>
  );
}

export function RealtimeCallDetails({
  botName,
  toolStatus,
  turns,
}: {
  botName: string;
  toolStatus: string | null;
  turns: readonly LiveCallTurn[];
}) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    if (!open) following.current = true;
    if (!open || !following.current || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, turns]);

  return (
    <div className="mt-1 flex flex-col gap-2 border-t border-border/70 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {toolStatus ? (
            <span
              role="status"
              aria-live="polite"
              data-call-lookup
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-xs font-medium text-foreground"
            >
              <Loader2
                aria-hidden
                className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none"
              />
              <span className="truncate">{toolStatus}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              Call stays separate · summary posts after hangup
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="h-7 rounded-full px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <MessageSquareText aria-hidden className="size-3.5" />
          Transcript{turns.length > 0 ? ` (${turns.length})` : ''}
          {open ? (
            <ChevronUp aria-hidden className="size-3" />
          ) : (
            <ChevronDown aria-hidden className="size-3" />
          )}
        </Button>
      </div>
      {open && (
        <div
          ref={listRef}
          onScroll={({ currentTarget: list }) => {
            following.current =
              list.scrollHeight - list.scrollTop - list.clientHeight <= FOLLOW_DISTANCE_PX;
          }}
          role="log"
          aria-live="polite"
          aria-label="Live call transcript"
          className="flex max-h-36 flex-col gap-1.5 overflow-y-auto rounded-md border border-border/60 bg-secondary/25 px-2.5 py-2 text-xs"
        >
          {turns.length === 0 ? (
            <p className="text-muted-foreground">
              Live captions appear here as you and {botName} speak.
            </p>
          ) : (
            turns.map((turn) => (
              <div key={turn.id} className="leading-relaxed">
                <span className="font-medium text-foreground">
                  {turn.role === 'user' ? 'You' : botName}:{' '}
                </span>
                <span className={turn.final ? 'text-foreground/90' : 'text-muted-foreground'}>
                  {turn.text}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
