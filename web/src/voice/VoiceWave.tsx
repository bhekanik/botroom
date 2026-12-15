import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { cn } from '@/lib';
import { formatClock } from './player-timeline';

const BARS = ['[--k:0.45]', '[--k:0.85]', '[--k:1.2]', '[--k:0.8]', '[--k:0.5]'] as const;

export function VoiceLevelMeter({
  meterRef,
  active,
  className,
}: {
  meterRef: RefObject<HTMLSpanElement | null>;
  active: boolean;
  className?: string;
}) {
  if (!active) return null;
  return (
    <span
      ref={meterRef}
      aria-hidden
      className={cn('flex h-4 shrink-0 items-center gap-[3px] [--level:0]', className)}
    >
      {BARS.map((k) => (
        <span
          key={k}
          className={cn(
            'h-4 w-[3px] origin-center rounded-full bg-foreground/70 transition-transform duration-[90ms] ease-out motion-reduce:transition-none [transform:scaleY(calc(0.2+var(--level)*var(--k)))] motion-reduce:[transform:scaleY(0.45)]',
            k,
          )}
        />
      ))}
    </span>
  );
}

export function SkipBack30Icon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className={cn('size-5', className)}>
      <path
        d="M5.6 8.2A8 8 0 1 1 4.2 14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 4.2v4.1h4.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="12.2"
        y="15.3"
        textAnchor="middle"
        fill="currentColor"
        fontSize="7.4"
        fontWeight="600"
        fontFamily="var(--font-sans)"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        30
      </text>
    </svg>
  );
}

export function SkipForward15Icon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className={cn('size-5', className)}>
      <path
        d="M18.4 8.2A8 8 0 1 0 19.8 14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.5 4.2v4.1h-4.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="11.8"
        y="15.3"
        textAnchor="middle"
        fill="currentColor"
        fontSize="7.4"
        fontWeight="600"
        fontFamily="var(--font-sans)"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        15
      </text>
    </svg>
  );
}

function keyTargetSeconds(
  key: string,
  shiftKey: boolean,
  shown: number,
  safeDuration: number,
): number | null {
  const step = shiftKey ? 15 : 5;
  if (key === 'ArrowRight' || key === 'ArrowUp') return Math.min(safeDuration, shown + step);
  if (key === 'ArrowLeft' || key === 'ArrowDown') return Math.max(0, shown - step);
  if (key === 'Home') return 0;
  if (key === 'End') return Math.max(0, safeDuration - 1);
  return null;
}

const EQ_DELAYS = ['0ms', '220ms', '440ms'];

export function PlayingEqualizer({ playing }: { playing: boolean }) {
  return (
    <span aria-hidden className="inline-flex h-3 items-end gap-[2px]">
      {EQ_DELAYS.map((delay, index) => (
        <span
          key={index}
          style={{ animationDelay: delay }}
          className={cn(
            'h-full w-[2px] rounded-full bg-current transition-transform duration-[160ms]',
            playing ? 'animate-eq-bar' : 'scale-y-[0.35]',
          )}
        />
      ))}
    </span>
  );
}

function ScrubberTrack({
  ratio,
  hoverRatio,
  marks,
  dragging,
  interactive,
  preparing,
  buffering,
}: {
  ratio: number;
  hoverRatio: number | null;
  marks: readonly number[];
  dragging: boolean;
  interactive: boolean;
  preparing: boolean;
  buffering: boolean;
}) {
  return (
    <>
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-full bg-border/80 transition-[height] duration-[120ms]',
          dragging ? 'h-1.5' : 'h-[3px] group-hover/scrub:h-[5px]',
        )}
      >
        {preparing || buffering ? (
          <div className="status-band h-full w-full opacity-70" />
        ) : (
          <>
            {hoverRatio !== null && !dragging && (
              <div
                style={{ width: `${hoverRatio * 100}%` }}
                className="absolute inset-y-0 left-0 rounded-full bg-foreground/20"
              />
            )}
            <div
              style={{ width: `${ratio * 100}%` }}
              className="relative h-full rounded-full bg-foreground transition-[width] duration-[80ms] ease-out motion-reduce:transition-none"
            />
            {marks.map((mark, index) => (
              <span
                key={index}
                aria-hidden
                style={{ left: `${mark * 100}%` }}
                className="pointer-events-none absolute inset-y-0 w-[1.5px] -translate-x-1/2 bg-card/90"
              />
            ))}
          </>
        )}
      </div>
      {interactive && !buffering && (
        <span
          aria-hidden
          style={{ left: `${ratio * 100}%` }}
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground shadow-sm transition-[width,height,opacity] duration-[120ms]',
            dragging
              ? 'size-3.5 opacity-100'
              : 'size-2.5 opacity-95 group-hover/scrub:size-3 group-focus-visible/scrub:size-3.5',
          )}
        />
      )}
    </>
  );
}

function useScrubberInteraction(
  trackRef: RefObject<HTMLDivElement | null>,
  safeDuration: number,
  interactive: boolean,
  onCommit: (seconds: number) => void,
) {
  const [dragging, setDragging] = useState(false);
  const [draft, setDraft] = useState(0);
  const [hoverSec, setHoverSec] = useState<number | null>(null);

  const timeFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || safeDuration <= 0) return 0;
    const clamped = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(clamped * safeDuration);
  };

  return {
    dragging,
    draft,
    hoverSec,
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (!interactive) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      setDraft(timeFromClientX(event.clientX));
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (!interactive) return;
      const next = timeFromClientX(event.clientX);
      if (dragging) setDraft(next);
      else if (event.pointerType === 'mouse') setHoverSec(next);
    },
    onPointerEnd: (event: PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      const next = timeFromClientX(event.clientX);
      setDragging(false);
      setHoverSec(null);
      onCommit(next);
    },
    onPointerLeave: () => {
      if (!dragging) setHoverSec(null);
    },
  };
}

function ScrubberBusy({ preparing }: { preparing: boolean }) {
  return (
    <div className="flex h-6 pointer-coarse:h-7 min-w-0 flex-1 items-center gap-2.5">
      <span className="status-band truncate text-xs font-medium text-foreground">
        {preparing ? 'Adapting code and tables for listening…' : 'Getting the voice…'}
      </span>
      <div className="h-[3px] min-w-12 flex-1 overflow-hidden rounded-full bg-border/80">
        <div className="status-band h-full w-full opacity-70" />
      </div>
    </div>
  );
}

function scrubberMetrics(
  position: number,
  safeDuration: number,
  dragging: boolean,
  draft: number,
  hoverSec: number | null,
) {
  const shown = dragging ? draft : Math.min(safeDuration, Math.max(0, position));
  const ratio = safeDuration > 0 ? Math.min(1, Math.max(0, shown / safeDuration)) : 0;
  const hoverRatio =
    hoverSec !== null && safeDuration > 0
      ? Math.min(1, Math.max(0, hoverSec / safeDuration))
      : null;
  const remaining = Math.max(0, safeDuration - shown);
  return {
    shown,
    ratio,
    hoverRatio,
    remaining,
    pillRatio: dragging ? ratio : hoverRatio,
    pillSec: dragging ? shown : hoverSec,
  };
}

export function PlayerScrubber({
  position,
  duration,
  preparing,
  buffering,
  marks = [],
  onCommit,
}: {
  position: number;
  duration: number;
  preparing: boolean;
  buffering: boolean;
  marks?: readonly number[];
  onCommit: (seconds: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const safeDuration = Math.max(0, duration);
  const interactive = !preparing && safeDuration > 0;
  const scrub = useScrubberInteraction(trackRef, safeDuration, interactive, onCommit);
  const m = scrubberMetrics(position, safeDuration, scrub.dragging, scrub.draft, scrub.hoverSec);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const target = keyTargetSeconds(event.key, event.shiftKey, m.shown, safeDuration);
    if (target === null) return;
    event.preventDefault();
    onCommit(target);
  };

  if (preparing || (buffering && safeDuration <= 0)) {
    return <ScrubberBusy preparing={preparing} />;
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="tabular shrink-0 text-[11px] leading-none text-muted-foreground">
        {formatClock(m.shown)}
      </span>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={interactive ? 0 : -1}
        aria-label="Playback position"
        aria-disabled={!interactive || undefined}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(safeDuration))}
        aria-valuenow={Math.round(m.shown)}
        aria-valuetext={`${formatClock(m.shown)} of ${formatClock(safeDuration)}`}
        onPointerDown={scrub.onPointerDown}
        onPointerMove={scrub.onPointerMove}
        onPointerUp={scrub.onPointerEnd}
        onPointerCancel={scrub.onPointerEnd}
        onPointerLeave={scrub.onPointerLeave}
        onKeyDown={onKeyDown}
        className={cn(
          'group/scrub relative flex h-6 pointer-coarse:h-7 min-w-0 flex-1 touch-none select-none items-center rounded-md',
          interactive ? 'cursor-pointer' : 'cursor-default',
        )}
      >
        {m.pillRatio !== null && m.pillSec !== null && interactive && (
          <span
            aria-hidden
            style={{ left: `${m.pillRatio * 100}%` }}
            className="tabular pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm"
          >
            {formatClock(m.pillSec)}
          </span>
        )}
        <ScrubberTrack
          ratio={m.ratio}
          hoverRatio={m.hoverRatio}
          marks={marks}
          dragging={scrub.dragging}
          interactive={interactive}
          preparing={preparing}
          buffering={buffering}
        />
      </div>
      <span className="tabular shrink-0 text-[11px] leading-none text-muted-foreground">
        {safeDuration > 0 ? `−${formatClock(m.remaining)}` : '0:00'}
      </span>
    </div>
  );
}
