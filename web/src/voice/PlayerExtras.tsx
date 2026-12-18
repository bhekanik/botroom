import { useEffect, useRef, useState } from 'react';
import { Captions, Check } from 'lucide-react';
import { cn } from '@/lib';
import { IconTip } from '@/components';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { player, RATES, type PlayerState } from './player';
import { formatClock, type SpeechSection } from './player-timeline';
import { stripCaramelAnnotations } from './speech-text';
import { voiceMode } from './voice-mode-store';

export function SpeedPicker({
  rate,
  onSelect,
}: {
  rate: number;
  onSelect: (next: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`Playback speed ${rate}×. Choose speed`}
            aria-expanded={open}
            className="tabular flex h-7 pointer-coarse:h-11 min-w-10 pointer-coarse:min-w-11 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/80 px-2 text-xs font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent"
          >
            {rate}×
          </button>
        }
      />
      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        className="w-auto min-w-[116px] gap-0.5 rounded-[14px] border border-border bg-card p-1 shadow-float"
      >
        <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Speed
        </div>
        {RATES.map((option) => {
          const selected = Math.abs(option - rate) < 0.01;
          return (
            <button
              key={option}
              type="button"
              onClick={() => {
                onSelect(option);
                setOpen(false);
              }}
              className={cn(
                'tabular flex h-8 pointer-coarse:h-10 w-full items-center justify-between gap-3 rounded-[10px] px-2.5 text-xs font-medium transition-colors duration-[100ms]',
                selected
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              <span>{option}×</span>
              {selected && (
                <Check aria-hidden className="size-3.5 text-foreground" strokeWidth={2} />
              )}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export function ScriptToggleButton({
  open,
  adapted,
  onToggle,
}: {
  open: boolean;
  adapted: boolean;
  onToggle: () => void;
}) {
  const label = open
    ? 'Hide spoken script'
    : adapted
      ? 'Show spoken summary script · C'
      : 'Show spoken script · C';
  return (
    <IconTip label={label}>
      <button
        type="button"
        aria-label={open ? 'Hide spoken script' : 'Show spoken script'}
        aria-pressed={open}
        onClick={onToggle}
        className={cn(
          'flex size-8 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-[120ms]',
          open
            ? 'bg-accent text-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <Captions aria-hidden className="size-4" strokeWidth={1.75} />
      </button>
    </IconTip>
  );
}

export function SpokenScriptDrawer({
  sections,
  activeChunk,
  adapted,
  onJumpTo,
}: {
  sections: readonly SpeechSection[];
  activeChunk: number;
  adapted: boolean;
  onJumpTo: (seconds: number) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeChunk]);

  if (!sections.length) return null;

  return (
    <div className="mb-1.5 border-b border-border/70 pb-1.5">
      <div className="mb-1 flex items-center justify-between px-1.5 text-[11px] text-muted-foreground">
        <span className="font-medium">
          {adapted ? 'Spoken summary (code & tables adapted)' : 'Spoken script'}
        </span>
        <span className="tabular">
          {Math.min(activeChunk + 1, sections.length)} / {sections.length}
        </span>
      </div>
      <div className="scroll-quiet flex max-h-32 flex-col gap-0.5 overflow-y-auto px-0.5">
        {sections.map((section) => {
          const active = section.index === activeChunk;
          return (
            <button
              key={section.index}
              ref={active ? activeRef : undefined}
              type="button"
              onClick={() => onJumpTo(section.startSec)}
              className={cn(
                'flex w-full items-baseline gap-2 rounded-[10px] px-2 py-1.5 text-left text-xs leading-relaxed transition-colors duration-[120ms]',
                active
                  ? 'bg-accent/90 font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
            >
              <span className="tabular shrink-0 text-[10px] text-muted-foreground">
                {formatClock(section.startSec)}
              </span>
              <span className="min-w-0 flex-1">{stripCaramelAnnotations(section.text)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function stepRate(current: number, delta: -1 | 1): number | null {
  const idx = RATES.findIndex((r) => r >= current - 0.001);
  const next = RATES[Math.max(0, Math.min(RATES.length - 1, (idx < 0 ? 1 : idx) + delta))];
  return next !== undefined && Math.abs(next - current) > 0.001 ? next : null;
}

type ShortcutCtx = {
  now: PlayerState;
  onJumpBy: (delta: number) => void;
  onSpeed: (rate: number) => void;
  onToggleScript: () => void;
};

function handlePlayerKey(event: KeyboardEvent, ctx: ShortcutCtx) {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (isEditableTarget(event.target) || voiceMode.snapshot().wanted) return;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
  const key = event.key.toLowerCase();
  if (key === ' ' || key === 'k') {
    event.preventDefault();
    if (ctx.now.status === 'paused') player.resume();
    else player.pause();
  } else if (key === 'j') {
    event.preventDefault();
    ctx.onJumpBy(-30);
  } else if (key === 'l') {
    event.preventDefault();
    ctx.onJumpBy(15);
  } else if (key === '[' || key === ']') {
    const next = stepRate(ctx.now.rate, key === ']' ? 1 : -1);
    if (next !== null) {
      event.preventDefault();
      ctx.onSpeed(next);
    }
  } else if (key === 'c') {
    event.preventDefault();
    ctx.onToggleScript();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    player.stop();
  }
}

export function usePlayerShortcuts(ctx: ShortcutCtx) {
  const active = ctx.now.status !== 'idle' && ctx.now.chrome !== 'none';
  const latest = useRef(ctx);

  useEffect(() => {
    latest.current = ctx;
  });

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => handlePlayerKey(event, latest.current);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
