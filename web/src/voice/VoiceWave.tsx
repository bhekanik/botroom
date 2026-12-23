import { useRef, useState, type ComponentProps, type PointerEvent, type RefObject } from 'react';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@/components/ui/slider';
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

type SeekDetails = Parameters<NonNullable<ComponentProps<typeof Slider>['onValueChange']>>[1];

function stepTarget(
  details: SeekDetails,
  next: number,
  shown: number,
  duration: number,
): number | null {
  if (details.reason === 'step-key' && details.event instanceof KeyboardEvent)
    return keyTargetSeconds(details.event.key, details.event.shiftKey, shown, duration);
  if (details.reason !== 'accessibility-adjust') return null;
  const change = next - shown;
  const far = Math.abs(change) < 5 ? shown + Math.sign(change) * 5 : next;
  return Math.min(duration, Math.max(0, far));
}

const within = (seconds: number, duration: number) =>
  duration > 0 ? Math.min(1, Math.max(0, seconds / duration)) : 0;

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
  const track = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const safeDuration = Math.max(0, duration);
  const interactive = !preparing && safeDuration > 0;
  const shown = draft ?? Math.min(safeDuration, Math.max(0, position));
  const hint = draft ?? hovered;

  if (preparing || (buffering && safeDuration <= 0)) {
    return <ScrubberBusy preparing={preparing} />;
  }

  const hover = (event: PointerEvent<HTMLDivElement>) => {
    const rect = track.current?.getBoundingClientRect();
    if (!interactive || event.pointerType !== 'mouse' || !rect?.width) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setHovered(Math.round(ratio * safeDuration));
  };

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="tabular shrink-0 text-[11px] leading-none text-muted-foreground">
        {formatClock(shown)}
      </span>
      <Slider
        className="group/scrub min-w-0 flex-1"
        value={shown}
        max={safeDuration || 1}
        step={0.1}
        disabled={!interactive}
        format={(seconds) => `${formatClock(seconds)} of ${formatClock(safeDuration)}`}
        onValueChange={(next, details) => {
          if (typeof next !== 'number') return;
          if (details.reason === 'drag' || details.reason === 'track-press') {
            setDraft(Math.round(next));
            return;
          }
          details.cancel();
          const target = stepTarget(details, next, shown, safeDuration);
          if (target !== null) onCommit(target);
        }}
        onValueCommit={() => {
          if (draft !== null) onCommit(draft);
          setDraft(null);
        }}
        onKeyUp={(event) => {
          if (event.key === 'Escape') setDraft(null);
        }}
      >
        <SliderControl
          className="h-6 rounded-md pointer-coarse:h-7"
          onPointerMove={hover}
          onPointerLeave={() => setHovered(null)}
        >
          {hint !== null && interactive && (
            <span
              aria-hidden
              style={{ left: `${within(hint, safeDuration) * 100}%` }}
              className="tabular pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm"
            >
              {formatClock(hint)}
            </span>
          )}
          <SliderTrack
            ref={track}
            className="transition-[height] duration-[120ms] data-horizontal:h-[3px] data-horizontal:group-hover/scrub:h-[5px] data-horizontal:data-dragging:h-1.5"
          >
            {buffering ? (
              <div className="status-band h-full w-full opacity-70" />
            ) : (
              <>
                {hovered !== null && draft === null && (
                  <div
                    style={{ width: `${within(hovered, safeDuration) * 100}%` }}
                    className="absolute inset-y-0 left-0 rounded-full bg-foreground/20"
                  />
                )}
                <SliderIndicator className="transition-[width] duration-[80ms] ease-out motion-reduce:transition-none" />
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
          </SliderTrack>
          <SliderThumb
            aria-label="Playback position"
            className={cn(
              'size-2.5 group-hover/scrub:size-3 has-focus-visible:size-3.5 data-dragging:size-3.5',
              buffering && 'opacity-0',
            )}
          />
        </SliderControl>
      </Slider>
      <span className="tabular shrink-0 text-[11px] leading-none text-muted-foreground">
        {safeDuration > 0 ? `−${formatClock(Math.max(0, safeDuration - shown))}` : '0:00'}
      </span>
    </div>
  );
}
