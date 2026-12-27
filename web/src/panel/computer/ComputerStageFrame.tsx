import { Activity, Loader2, Maximize, Minimize, Monitor, X } from 'lucide-react';
import type { Bot, CloudJob } from '@/data';
import { Button } from '@/components/ui/button';
import { DialogTitle } from '@/components/ui/dialog';
import { ControlCountdown } from './ControlCountdown';
import { LiveScreenViewport } from './LiveScreen';
import { RecentActions } from './RecentActions';

function StageDot({ held, needsYou, live }: { held: boolean; needsYou: boolean; live: boolean }) {
  if (needsYou) return <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-amber-500" />;
  if (held) return <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-info" />;
  if (live) return <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-emerald-500" />;
  return <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-muted-foreground/50" />;
}

export function StageHeader({
  botName,
  statusLabel,
  held,
  needsYou,
  needsHost,
  live,
  stillLine,
  controlExpiresAt,
  canSeeActivity,
  showActivity,
  expanded,
  busy,
  onToggleActivity,
  onToggleFullscreen,
  onClose,
}: {
  botName: string;
  statusLabel: string;
  held: boolean;
  needsYou: boolean;
  needsHost: string | null;
  live: boolean;
  stillLine: string | null;
  controlExpiresAt: number | null | undefined;
  canSeeActivity: boolean;
  showActivity: boolean;
  expanded: boolean;
  busy: boolean;
  onToggleActivity: () => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
}) {
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-border/80 bg-card/90 px-3.5 py-2.5 sm:px-4">
      <StageDot held={held} needsYou={needsYou} live={live} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <DialogTitle className="truncate text-sm font-semibold">{statusLabel}</DialogTitle>
          {!statusLabel.includes(botName) && (
            <span className="truncate text-xs text-muted-foreground">· {botName}</span>
          )}
          {needsHost && (needsYou || held) && (
            <span
              className={
                needsYou
                  ? 'rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300'
                  : 'rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground'
              }
            >
              {needsHost}
            </span>
          )}
          {held && <ControlCountdown expiresAt={controlExpiresAt} />}
        </div>
        {!held && !needsYou && stillLine && (
          <p role="status" aria-live="polite" className="truncate text-xs text-muted-foreground">
            {botName} is {stillLine}
          </p>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {canSeeActivity && (
          <Button
            type="button"
            variant={showActivity ? 'secondary' : 'ghost'}
            size="sm"
            aria-label="Activity"
            aria-pressed={showActivity}
            onClick={onToggleActivity}
          >
            <Activity className="size-3.5 sm:mr-1.5" aria-hidden />
            <span className="hidden sm:inline">Activity</span>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={expanded ? 'Exit full screen' : 'Full screen'}
          onClick={onToggleFullscreen}
        >
          {expanded ? (
            <Minimize className="size-4" strokeWidth={1.75} />
          ) : (
            <Maximize className="size-4" strokeWidth={1.75} />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close screen"
          disabled={busy}
          onClick={onClose}
        >
          <X className="size-4" strokeWidth={1.75} />
        </Button>
      </div>
    </header>
  );
}

export function StageViewport({
  bot,
  chatId,
  activeJob,
  activeMode,
  starting,
  transitioning,
  showActivity,
}: {
  bot: Bot;
  chatId: string;
  activeJob: CloudJob | null;
  activeMode: 'watch' | 'control';
  starting: boolean;
  transitioning: string | null;
  showActivity: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-h-0 flex-1 items-center justify-center bg-neutral-950/90 p-2 sm:p-4">
        {activeJob ? (
          <div className="aspect-[4/3] max-h-full w-full max-w-[960px]">
            <LiveScreenViewport
              key={`${activeJob.id}:${activeMode}`}
              chatId={chatId}
              jobId={activeJob.id}
              mode={activeMode}
              botName={bot.name}
              transitioning={transitioning}
              className="h-full w-full shadow-lg ring-1 ring-white/10"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-center text-sm text-neutral-300">
            {starting ? (
              <>
                <Loader2 aria-hidden className="size-5 animate-spin" />
                <p>{bot.name} is starting its computer…</p>
              </>
            ) : (
              <>
                <Monitor aria-hidden className="size-6 opacity-70" />
                <p>No live screen is active right now.</p>
              </>
            )}
          </div>
        )}
      </div>
      {showActivity && (
        <aside
          aria-label="Recent computer actions"
          className="scroll-quiet max-h-56 shrink-0 overflow-y-auto border-t border-border/80 bg-card lg:max-h-none lg:w-80 lg:border-t-0 lg:border-l"
        >
          <div className="border-b border-border/60 px-3.5 py-2 text-xs font-medium text-muted-foreground">
            Recent actions
          </div>
          <RecentActions bot={bot} limit={15} bare />
        </aside>
      )}
    </div>
  );
}
