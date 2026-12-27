import { Brain, CheckCircle2, ChevronRight, Clock3, Monitor } from 'lucide-react';
import { panelSnapshot, type Bot } from '@/data';
import { cn } from '@/lib';
import type { PanelTab } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { botWaitingSections, sectionCount } from '../requests/waiting-rows';

const CELL_BASE =
  'group flex min-w-0 flex-col gap-0.5 px-3 py-2 text-left transition-colors duration-[120ms] focus-visible:outline-none';

function workSummary(waitingCount: number, openWork: number, schedules: number): string {
  if (waitingCount > 0) return `${waitingCount} waiting`;
  if (openWork > 0) return `${openWork} open`;
  if (schedules > 0) return `${schedules} active`;
  return 'Clear';
}

function memorySummary(notes: number): string {
  if (notes === 1) return '1 note';
  return notes > 1 ? `${notes} notes` : 'Empty';
}

type ComputerMood = 'needs-you' | 'held' | 'live' | 'starting' | 'needs-review' | 'idle';

function computerMoodOf(
  computer: { state?: string; controlledBy?: string | null; needsYou?: boolean } | undefined,
): ComputerMood {
  if (!computer) return 'idle';
  if (computer.controlledBy === 'you') return 'held';
  if (computer.needsYou) return 'needs-you';
  if (computer.state === 'running' || computer.controlledBy === 'bot') return 'live';
  if (computer.state === 'starting') return 'starting';
  if (computer.state === 'needs_review') return 'needs-review';
  return 'idle';
}

function computerSummary(mood: ComputerMood): string {
  switch (mood) {
    case 'needs-you':
      return 'Needs you';
    case 'held':
      return 'In control';
    case 'live':
      return 'Live';
    case 'starting':
      return 'Starting';
    case 'needs-review':
      return 'Needs look';
    default:
      return 'Idle';
  }
}

export function PanelOverviewStrip({ bot, onTab }: { bot: Bot; onTab?: (tab: PanelTab) => void }) {
  const { state } = useWorkspace();
  const snapshot = panelSnapshot(state);
  const waitingCount = botWaitingSections(state, bot.id).reduce(
    (sum, section) => sum + sectionCount(section),
    0,
  );
  const schedules = snapshot.schedules.filter(
    (s) => s.botId === bot.id && s.spec.type !== 'arrival_watch' && s.enabled,
  ).length;
  const computer = snapshot.botComputers.get(bot.id);
  const computerMood = computerMoodOf(computer);

  return (
    <div
      data-panel-overview
      className="grid grid-cols-3 divide-x divide-border/70 overflow-hidden rounded-[14px] bg-muted/55 dark:bg-muted/60"
    >
      <button
        type="button"
        onClick={() => onTab?.('work')}
        className={cn(
          CELL_BASE,
          waitingCount > 0
            ? 'bg-amber-500/[0.06] hover:bg-amber-500/[0.11] focus-visible:bg-amber-500/[0.11]'
            : 'hover:bg-accent/60 focus-visible:bg-accent/60',
        )}
      >
        <span className="flex w-full items-center gap-1 text-[11px] font-medium text-muted-foreground">
          {waitingCount > 0 ? (
            <Clock3
              aria-hidden
              className="size-3 text-amber-600 dark:text-amber-400"
              strokeWidth={2}
            />
          ) : (
            <CheckCircle2 aria-hidden className="size-3" strokeWidth={1.75} />
          )}
          <span className="min-w-0 flex-1 truncate">Work</span>
          <ChevronRight
            aria-hidden
            className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
            strokeWidth={1.75}
          />
        </span>
        <span
          className={cn(
            'truncate text-sm font-medium tabular',
            waitingCount > 0 ? 'text-amber-800 dark:text-amber-400' : 'text-foreground',
          )}
        >
          {workSummary(waitingCount, snapshot.work.length, schedules)}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onTab?.('memory')}
        className={cn(CELL_BASE, 'hover:bg-accent/60 focus-visible:bg-accent/60')}
      >
        <span className="flex w-full items-center gap-1 text-[11px] font-medium text-muted-foreground">
          <Brain aria-hidden className="size-3" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate">Memory</span>
          <ChevronRight
            aria-hidden
            className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
            strokeWidth={1.75}
          />
        </span>
        <span className="truncate text-sm font-medium tabular text-foreground">
          {memorySummary(snapshot.knowledge.length)}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onTab?.('computer')}
        className={cn(
          CELL_BASE,
          computerMood === 'needs-you'
            ? 'bg-amber-500/[0.08] hover:bg-amber-500/[0.13] focus-visible:bg-amber-500/[0.13]'
            : computerMood === 'held'
              ? 'bg-info/[0.08] hover:bg-info/[0.13] focus-visible:bg-info/[0.13]'
              : computerMood === 'live'
                ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.11] focus-visible:bg-emerald-500/[0.11]'
                : 'hover:bg-accent/60 focus-visible:bg-accent/60',
        )}
      >
        <span className="flex w-full items-center gap-1 text-[11px] font-medium text-muted-foreground">
          <Monitor aria-hidden className="size-3" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate">Computer</span>
          <ChevronRight
            aria-hidden
            className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
            strokeWidth={1.75}
          />
        </span>
        <span
          className={cn(
            'flex items-center gap-1.5 truncate text-sm font-medium',
            computerMood === 'needs-you' ? 'text-amber-800 dark:text-amber-400' : 'text-foreground',
          )}
        >
          {(computerMood === 'live' || computerMood === 'needs-you' || computerMood === 'held') && (
            <span
              aria-hidden
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                computerMood === 'needs-you'
                  ? 'bg-amber-500'
                  : computerMood === 'held'
                    ? 'bg-info'
                    : 'bg-emerald-500',
              )}
            />
          )}
          <span className="truncate">{computerSummary(computerMood)}</span>
        </span>
      </button>
    </div>
  );
}
