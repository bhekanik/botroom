import { useRef, type ReactNode } from 'react';
import { Expand, Loader2, Maximize, Monitor, RefreshCw, WifiOff } from 'lucide-react';
import { IconTip } from '@/components';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib';
import { stageRecentlyClosed } from './computer-stage-store';
import { useViewFrame, type ViewStreamState } from './use-view-frame';
import type { ViewMode } from './view-socket';

export function LiveScreenViewport({
  chatId,
  jobId,
  mode,
  botName,
  pausedForStage = false,
  onFocusStage,
  transitioning,
  className,
}: {
  chatId: string;
  jobId: string;
  mode: ViewMode;
  botName: string;
  pausedForStage?: boolean;
  onFocusStage?: () => void;
  transitioning?: string | null;
  className?: string;
}) {
  if (pausedForStage) {
    return (
      <div
        className={cn(
          'flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-[10px] border border-border/70 bg-background/80 px-4 text-center',
          className,
        )}
      >
        <Monitor aria-hidden className="size-5 text-muted-foreground" strokeWidth={1.6} />
        <p className="text-sm font-medium text-foreground">Open in expanded screen</p>
        <p className="text-xs text-muted-foreground">
          Viewing {botName}’s computer in the full workspace.
        </p>
        {onFocusStage && (
          <Button variant="outline" size="sm" onClick={onFocusStage}>
            Focus screen
          </Button>
        )}
      </div>
    );
  }
  return (
    <ActiveScreenViewport
      chatId={chatId}
      jobId={jobId}
      mode={mode}
      botName={botName}
      initialTake={Boolean(onFocusStage && stageRecentlyClosed(chatId))}
      transitioning={transitioning}
      className={className}
    />
  );
}

function ActiveScreenViewport({
  chatId,
  jobId,
  mode,
  botName,
  initialTake,
  transitioning,
  className,
}: {
  chatId: string;
  jobId: string;
  mode: ViewMode;
  botName: string;
  initialTake: boolean;
  transitioning?: string | null;
  className?: string;
}) {
  const view = useViewFrame(chatId, jobId, mode, true, initialTake);
  return (
    <div className={cn('relative overflow-hidden rounded-[10px] bg-background', className)}>
      <iframe
        key={view.frameKey}
        ref={view.frame}
        src={view.src}
        onLoad={view.onFrameLoad}
        sandbox="allow-scripts"
        title={`${botName}’s cloud computer`}
        allow="fullscreen"
        className="block aspect-[4/3] w-full border-0"
      />
      <StreamOverlay
        stream={view.stream}
        botName={botName}
        transitioning={transitioning}
        onReconnect={() => view.reconnect(false)}
        onTakeView={() => view.reconnect(true)}
      />
    </div>
  );
}

function StreamOverlay({
  stream,
  botName,
  transitioning,
  onReconnect,
  onTakeView,
}: {
  stream: ViewStreamState;
  botName: string;
  transitioning?: string | null;
  onReconnect: () => void;
  onTakeView: () => void;
}) {
  if (transitioning) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/85 px-4 text-center backdrop-blur-[2px]"
      >
        <Loader2 aria-hidden className="size-5 animate-spin text-foreground" />
        <p className="text-sm font-medium text-foreground">{transitioning}</p>
      </div>
    );
  }
  if (stream.kind === 'ready' || stream.kind === 'live') return null;
  if (stream.kind === 'loading' || stream.kind === 'connecting' || stream.kind === 'reconnecting') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/75 px-4 text-center backdrop-blur-[1px]"
      >
        <Loader2 aria-hidden className="size-4 animate-spin text-muted-foreground" />
        <p className="text-xs font-medium text-muted-foreground">
          {stream.kind === 'reconnecting' ? stream.reason : `Connecting to ${botName}’s screen…`}
        </p>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-background/92 px-4 text-center backdrop-blur-[2px]"
    >
      <WifiOff aria-hidden className="size-5 text-muted-foreground" strokeWidth={1.75} />
      <p className="max-w-xs text-sm font-medium text-foreground">
        {stream.kind === 'busy'
          ? 'Open in another tab or device'
          : stream.kind === 'ended'
            ? 'Live screen paused'
            : 'Screen disconnected'}
      </p>
      <p className="max-w-xs text-xs text-muted-foreground">{stream.reason}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {stream.kind === 'busy' ? (
          <Button size="sm" onClick={onTakeView}>
            Show here
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={onReconnect}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
            Reconnect
          </Button>
        )}
      </div>
    </div>
  );
}

export function LiveScreen({
  chatId,
  jobId,
  mode,
  botName,
  label,
  lead,
  action,
  onExpand,
  pausedForStage,
  transitioning,
}: {
  chatId: string;
  jobId: string;
  mode: ViewMode;
  botName: string;
  label: string;
  lead: ReactNode;
  action?: ReactNode;
  onExpand?: () => void;
  pausedForStage?: boolean;
  transitioning?: string | null;
}) {
  const frame = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="flex items-center gap-2">
        {lead}
        <p role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-sm font-medium">
          {label}
        </p>
        {onExpand ? (
          <IconTip label="Expand screen" side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label="Expand screen" onClick={onExpand}>
              <Expand className="size-3.5" strokeWidth={1.75} />
            </Button>
          </IconTip>
        ) : (
          <IconTip label="Full screen" side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Full screen"
              onClick={() => {
                void frame.current?.requestFullscreen?.().catch(() => {});
              }}
            >
              <Maximize className="size-3.5" strokeWidth={1.75} />
            </Button>
          </IconTip>
        )}
        {action}
      </div>
      <div ref={frame} className="[&:fullscreen]:rounded-none">
        <LiveScreenViewport
          chatId={chatId}
          jobId={jobId}
          mode={mode}
          botName={botName}
          pausedForStage={pausedForStage}
          onFocusStage={onExpand}
          transitioning={transitioning}
        />
      </div>
    </>
  );
}
