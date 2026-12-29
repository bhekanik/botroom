import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pause, Play, RotateCcw, Square, Volume2, X } from 'lucide-react';
import { cn } from '@/lib';
import { ComposerExpansion, IconTip } from '@/components';
import { player } from './player';
import { formatClock } from './player-timeline';
import { usePlayerState, useReadAloud } from './use-read-aloud';
import { voiceMode } from './voice-mode-store';
import { PlayerScrubber, PlayingEqualizer, SkipBack30Icon, SkipForward15Icon } from './VoiceWave';
import {
  ScriptToggleButton,
  SpeedPicker,
  SpokenScriptDrawer,
  usePlayerShortcuts,
} from './PlayerExtras';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

function readAloudButtonMeta(
  mine: boolean,
  paused: boolean,
  botName: string,
  savedSec: number | null,
  voiceModeOn: boolean,
): { label: string; tip: string } {
  if (voiceModeOn && !mine)
    return { label: `Read aloud unavailable while voice mode is on`, tip: 'Stop voice mode first' };
  if (paused) return { label: `Resume reading the message from ${botName}`, tip: 'Resume reading' };
  if (mine) return { label: `Pause reading the message from ${botName}`, tip: 'Pause reading' };
  if (savedSec !== null) {
    const at = formatClock(savedSec);
    return {
      label: `Resume ${at} for the message from ${botName}`,
      tip: `Resume at ${at}`,
    };
  }
  return { label: `Read the message from ${botName} aloud`, tip: 'Read aloud' };
}

function ReadAloudIcon({
  loading,
  paused,
  mine,
  hasSaved,
}: {
  loading: boolean;
  paused: boolean;
  mine: boolean;
  hasSaved: boolean;
}) {
  if (loading)
    return (
      <Volume2
        aria-hidden
        className="size-3.5 animate-pulse text-foreground motion-reduce:animate-none"
        strokeWidth={1.75}
      />
    );
  if (paused || hasSaved)
    return <Play aria-hidden className="size-3 fill-current" strokeWidth={0} />;
  if (mine) return <Pause aria-hidden className="size-3 fill-current" strokeWidth={0} />;
  return <Volume2 aria-hidden className="size-3.5" strokeWidth={1.75} />;
}

export function ReadAloudButton({
  messageId,
  botName,
  markdown,
  className,
}: {
  messageId: string;
  botName: string;
  markdown: string;
  className?: string;
}) {
  const { read } = useReadAloud();
  const now = usePlayerState();
  const voiceModeOn = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  const mine = now.id === messageId && now.status !== 'idle' && now.chrome !== 'none';
  const paused = mine && now.status === 'paused';
  const saved = mine ? null : player.savedPosition(messageId);
  const blocked = voiceModeOn && !mine;
  const { label, tip } = readAloudButtonMeta(
    mine,
    paused,
    botName,
    saved?.globalSec ?? null,
    voiceModeOn,
  );
  return (
    <IconTip label={tip}>
      <Button
        aria-label={label}
        aria-pressed={mine}
        aria-disabled={blocked || undefined}
        onClick={() => {
          if (blocked) return;
          if (paused) player.resume();
          else if (mine) player.pause();
          else read(messageId, botName, markdown);
        }}
        variant="ghost"
        size={saved !== null ? 'sm' : 'icon-xs'}
        className={cn(
          'aria-disabled:cursor-default aria-disabled:opacity-40',
          saved !== null && 'gap-1 text-xs text-foreground pointer-coarse:h-11',
          className,
          saved !== null && 'w-auto px-2 pointer-coarse:w-auto pointer-coarse:px-3',
        )}
      >
        <ReadAloudIcon
          loading={mine && now.status === 'loading'}
          paused={paused}
          mine={mine}
          hasSaved={saved !== null}
        />
        {saved !== null && (
          <span className="tabular text-[11px] leading-none">
            Resume {formatClock(saved.globalSec)}
          </span>
        )}
      </Button>
    </IconTip>
  );
}

function PlayerContextStrip({
  otherTitle,
  adapted,
  undoFrom,
  resumedFrom,
  onUndo,
  onRestart,
}: {
  otherTitle: string | null;
  adapted: boolean;
  undoFrom: number | null;
  resumedFrom: number | null;
  onUndo: () => void;
  onRestart: () => void;
}) {
  if (!otherTitle && !adapted && undoFrom === null && resumedFrom === null) return null;
  return (
    <div className="col-span-3 flex flex-wrap items-center gap-1.5 text-[11px] sm:order-3 sm:col-span-1 sm:shrink-0">
      {otherTitle && (
        <span className="max-w-28 truncate font-medium text-foreground">{otherTitle}</span>
      )}
      {adapted && (
        <IconTip label="Code and tables adapted for listening">
          <Badge
            variant="outline"
            className="border-border/80 bg-accent/70 text-[10px] text-foreground/80"
          >
            Summary
          </Badge>
        </IconTip>
      )}
      {undoFrom !== null && (
        <Button
          onClick={onUndo}
          variant="secondary"
          size="xs"
          className="pointer-coarse:h-8 rounded-full text-[11px]"
        >
          <RotateCcw aria-hidden className="size-3" strokeWidth={1.75} />
          Go back
        </Button>
      )}
      {resumedFrom !== null && (
        <Button
          onClick={onRestart}
          variant="ghost"
          size="xs"
          className="pointer-coarse:h-8 rounded-full text-[11px]"
        >
          Start over
        </Button>
      )}
    </div>
  );
}

function PlayerErrorRow({ error, onStop }: { error: string; onStop: () => void }) {
  const settings = useSettingsNavigation();
  return (
    <div className="flex min-h-10 items-center gap-2">
      <span role="alert" className="min-w-0 flex-1 text-xs leading-snug text-destructive">
        {error}
      </span>
      {error.includes('Settings') && (
        <Button
          onClick={() => settings.open('voice')}
          variant="secondary"
          size="sm"
          className="pointer-coarse:h-11 rounded-full text-xs"
        >
          Voice settings
        </Button>
      )}
      <IconTip label="Dismiss">
        <Button
          variant="ghost"
          size="icon"
          className="pointer-coarse:size-11 rounded-full"
          aria-label="Dismiss"
          onClick={onStop}
        >
          <X aria-hidden className="size-4" strokeWidth={1.75} />
        </Button>
      </IconTip>
    </div>
  );
}

function PlayerControls({
  now,
  scriptOpen,
  hasScript,
  onSpeed,
  onJumpBy,
  onToggleScript,
  onStop,
}: {
  now: ReturnType<typeof usePlayerState>;
  scriptOpen: boolean;
  hasScript: boolean;
  onSpeed: (rate: number) => void;
  onJumpBy: (delta: number) => void;
  onToggleScript: () => void;
  onStop: () => void;
}) {
  const paused = now.status === 'paused';
  const canSeek = !now.preparing && now.duration > 0;
  return (
    <>
      <div className="flex items-center gap-0.5 justify-self-start max-[360px]:gap-0 sm:order-4">
        <SpeedPicker rate={now.rate} onSelect={onSpeed} />
        <ScriptToggleButton
          open={scriptOpen}
          disabled={!hasScript}
          adapted={now.adapted}
          onToggle={onToggleScript}
        />
      </div>
      <div className="flex items-center justify-self-center gap-1 max-[360px]:gap-0 sm:order-1">
        <IconTip label="Rewind 30 seconds · J">
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11 rounded-full sm:order-2"
            disabled={!canSeek}
            aria-label="Rewind 30 seconds"
            onClick={() => onJumpBy(-30)}
          >
            <SkipBack30Icon />
          </Button>
        </IconTip>
        <IconTip label={paused ? 'Resume · Space' : 'Pause · Space'}>
          <Button
            aria-label={paused ? 'Resume reading' : 'Pause reading'}
            onClick={() => (paused ? player.resume() : player.pause())}
            variant="inverse"
            size="icon"
            className="pointer-coarse:size-11 rounded-full active:scale-95 sm:order-1"
          >
            {paused ? (
              <Play aria-hidden className="ml-0.5 size-3.5 fill-current" strokeWidth={0} />
            ) : (
              <Pause aria-hidden className="size-3.5 fill-current" strokeWidth={0} />
            )}
          </Button>
        </IconTip>
        <IconTip label="Forward 15 seconds · L">
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11 rounded-full sm:order-3"
            disabled={!canSeek}
            aria-label="Forward 15 seconds"
            onClick={() => onJumpBy(15)}
          >
            <SkipForward15Icon />
          </Button>
        </IconTip>
      </div>
      <div className="flex items-center justify-self-end sm:order-5">
        <IconTip label="Stop reading · Esc">
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              'pointer-coarse:size-11 rounded-full',
              'text-muted-foreground hover:bg-destructive/12 hover:text-destructive',
            )}
            aria-label="Stop reading"
            onClick={onStop}
          >
            <Square aria-hidden className="size-3 fill-current" strokeWidth={0} />
          </Button>
        </IconTip>
      </div>
    </>
  );
}

function useJumpUndo(activeId: string | null, active: boolean) {
  const [undoState, setUndoState] = useState<{ id: string | null; from: number } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );

  const remember = (fromSeconds: number, toSeconds: number) => {
    if (Math.abs(toSeconds - fromSeconds) < 10) return;
    setUndoState({ id: activeId, from: fromSeconds });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => {
      undoTimer.current = null;
      setUndoState(null);
    }, 8000);
  };

  const clear = () => setUndoState(null);
  const from = active && undoState?.id === activeId ? undoState.from : null;
  return { from, remember, clear };
}

function sectionMarkRatios(sections: readonly { startSec: number }[], duration: number): number[] {
  if (sections.length <= 1 || duration <= 0) return [];
  return sections
    .slice(1)
    .map((section) => section.startSec / duration)
    .filter((ratio) => ratio > 0.03 && ratio < 0.97);
}

function PlayerActiveBody({
  now,
  otherTitle,
  scriptOpen,
  undo,
  onSpeed,
  onJumpBy,
  onToggleScript,
}: {
  now: ReturnType<typeof usePlayerState>;
  otherTitle: string | null;
  scriptOpen: boolean;
  undo: ReturnType<typeof useJumpUndo>;
  onSpeed: (rate: number) => void;
  onJumpBy: (delta: number) => void;
  onToggleScript: () => void;
}) {
  const sections = useMemo(() => (now.preparing ? [] : player.sections()), [now]);
  const marks = sectionMarkRatios(sections, now.duration);
  const commit = (target: number) => {
    undo.remember(now.position, target);
    player.seekTo(target);
  };
  return (
    <>
      <ComposerExpansion>
        {scriptOpen && (
          <SpokenScriptDrawer
            sections={sections}
            activeChunk={now.chunk}
            adapted={now.adapted}
            onJumpTo={commit}
          />
        )}
      </ComposerExpansion>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-2 gap-y-0.5 max-[360px]:gap-x-0 sm:flex sm:items-center sm:gap-2">
        <PlayerContextStrip
          otherTitle={otherTitle}
          adapted={now.adapted}
          undoFrom={undo.from}
          resumedFrom={now.resumedFrom}
          onUndo={() => {
            if (undo.from === null) return;
            undo.clear();
            player.seekTo(undo.from);
          }}
          onRestart={() => {
            undo.clear();
            player.restart();
          }}
        />
        <div className="col-span-3 flex min-w-0 items-center gap-2 sm:order-2 sm:col-span-1 sm:flex-1">
          {!now.preparing && now.status === 'playing' && (
            <span className="hidden text-muted-foreground sm:inline-flex">
              <PlayingEqualizer playing />
            </span>
          )}
          <PlayerScrubber
            position={now.position}
            duration={now.duration}
            preparing={now.preparing}
            buffering={now.buffering}
            marks={marks}
            onCommit={commit}
          />
        </div>
        <PlayerControls
          now={now}
          scriptOpen={scriptOpen}
          hasScript={sections.length > 0}
          onSpeed={onSpeed}
          onJumpBy={onJumpBy}
          onToggleScript={onToggleScript}
          onStop={() => player.stop()}
        />
      </div>
    </>
  );
}

export function PlayerBar({
  now,
  docked,
}: {
  now: ReturnType<typeof usePlayerState>;
  docked: 'above-composer' | 'bottom';
}) {
  const { bot } = useWorkspace();
  const { setSpeed } = useReadAloud();
  const [scriptOpenFor, setScriptOpenFor] = useState<string | null>(null);
  const active = now.status !== 'idle';
  const undo = useJumpUndo(now.id, active);

  useEffect(() => {
    const stop = () => player.stop();
    window.addEventListener('pagehide', stop);
    return () => window.removeEventListener('pagehide', stop);
  }, []);

  const jumpBy = (delta: number) => {
    const target = Math.max(0, Math.min(now.duration, now.position + delta));
    undo.remember(now.position, target);
    player.seekBy(delta);
  };

  const scriptOpen = now.id !== null && scriptOpenFor === now.id;
  const toggleScript = () => setScriptOpenFor((prev) => (prev === now.id ? null : now.id));

  usePlayerShortcuts({
    now,
    onJumpBy: jumpBy,
    onSpeed: (rate) => void setSpeed(rate),
    onToggleScript: toggleScript,
  });

  const sameBot = Boolean(bot && now.botId && bot.id === now.botId);
  const otherTitle = !sameBot && now.title ? now.title : null;

  return (
    <div
      className={cn(
        'shrink-0 px-3 pt-0.5 sm:px-4',
        docked === 'bottom' ? 'pb-[max(8px,env(safe-area-inset-bottom))]' : 'pb-1.5',
      )}
    >
      <div
        role="region"
        aria-label="Read aloud"
        data-player
        className="relative isolate mx-auto w-full max-w-[728px] rounded-[18px] border border-transparent px-2.5 py-1.5 transition-[border-radius] duration-[160ms] max-[360px]:px-1.5 sm:rounded-full sm:px-2 sm:has-[[data-composer-expansion]]:rounded-[18px]"
      >
        <div
          aria-hidden
          data-composer-surface
          className="pointer-events-none absolute inset-0 -z-10 origin-bottom rounded-[inherit] border border-border/80 bg-card/95 shadow-float backdrop-blur-md"
        />
        {!active && now.error ? (
          <PlayerErrorRow error={now.error} onStop={() => player.stop()} />
        ) : (
          <PlayerActiveBody
            now={now}
            otherTitle={otherTitle}
            scriptOpen={scriptOpen}
            undo={undo}
            onSpeed={(rate) => void setSpeed(rate)}
            onJumpBy={jumpBy}
            onToggleScript={toggleScript}
          />
        )}
      </div>
    </div>
  );
}
