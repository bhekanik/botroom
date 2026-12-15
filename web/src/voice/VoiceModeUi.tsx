import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react';
import { AudioLines, Pause, Play, RotateCcw, SkipForward, Square, Volume2, X } from 'lucide-react';
import { cn } from '@/lib';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { BotFace } from '@/faces';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { useQuery } from '@tanstack/react-query';
import { sttProviderLabel, voiceQuery } from './voice-data';
import {
  NOTICE_ACTION,
  voiceMode,
  voiceModeActions,
  type Notice,
  type VoiceModeView,
} from './voice-mode-store';
import { VoiceLevelMeter } from './VoiceWave';
import type { VoiceModeProps } from './VoiceModeEngine';

const useView = () => useSyncExternalStore(voiceMode.subscribe, voiceMode.snapshot);

export function VoiceModeDriver(props: VoiceModeProps) {
  const { wanted } = useView();
  const [Engine, setEngine] = useState<ComponentType<VoiceModeProps> | null>(null);
  useEffect(() => {
    if (!wanted || Engine) return;
    let stale = false;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        voiceMode.request(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    void import('./VoiceModeEngine')
      .then((module) => {
        if (!stale) setEngine(() => module.VoiceModeEngine);
      })
      .catch(() => {
        if (stale) return;
        voiceMode.setNotice({
          message: 'Voice mode didn’t load. Check your connection, then try again.',
          settings: false,
        });
        voiceMode.request(false);
      });
    return () => {
      stale = true;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [wanted, Engine]);
  useEffect(() => () => voiceMode.request(false), [props.chatId]);
  return Engine ? <Engine {...props} /> : null;
}

export function VoiceModeButton({ blocked }: { blocked: boolean }) {
  const { wanted } = useView();
  const label = wanted ? 'Stop voice mode' : 'Start voice mode';
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={wanted}
            aria-disabled={blocked && !wanted}
            onClick={() => {
              if (!(blocked && !wanted)) voiceMode.request(!wanted);
            }}
            className={cn(
              'flex size-9 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-[120ms] aria-disabled:opacity-40',
              wanted
                ? 'bg-destructive/15 text-destructive hover:bg-destructive/25'
                : 'bg-accent text-foreground hover:bg-accent/70',
            )}
          >
            <AudioLines aria-hidden className="size-[18px]" strokeWidth={1.75} />
          </button>
        }
      />
      <TooltipContent>
        {wanted ? 'Stop voice mode · Esc' : blocked ? 'Finish dictating first' : 'Talk hands-free'}
      </TooltipContent>
    </Tooltip>
  );
}

const actionButton =
  'flex h-8 pointer-coarse:h-11 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent';

function VoiceModePresence({
  phase,
  live,
  lead,
  haloRef,
}: {
  phase: VoiceModeView['session']['phase'];
  live: boolean;
  lead: ReactNode;
  haloRef: RefObject<HTMLDivElement | null>;
}) {
  const { bot, faces } = useWorkspace();
  const face = bot ? faces.get(bot.id) : undefined;
  if (!face) return <>{lead}</>;
  const voicePose =
    phase === 'speaking' ? 'speaking' : live && phase === 'listening' ? 'listening' : null;
  return (
    <div
      ref={haloRef}
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-full p-0.5 transition-shadow duration-[160ms] [--level:0]',
        live && 'ring-2 ring-destructive/50',
        phase === 'speaking' && !live && 'ring-2 ring-foreground/25',
      )}
    >
      <BotFace
        face={face}
        state={phase === 'thinking' ? 'thinking' : 'idle'}
        voicePose={voicePose}
        size={36}
      />
    </div>
  );
}

export function VoiceModeBar({ botName }: { botName: string }) {
  const { wanted, session, notice } = useView();
  const { bot, faces } = useWorkspace();
  const speech = useQuery({ ...voiceQuery, enabled: wanted }).data;
  const meter = useRef<HTMLSpanElement>(null);
  const halo = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sink = voiceMode.levelSink;
    sink.current = (level) => {
      const clamped = level.toFixed(3);
      meter.current?.style.setProperty('--level', clamped);
      halo.current?.style.setProperty('--level', clamped);
    };
    return () => {
      sink.current = null;
    };
  }, []);

  if (!wanted && session.phase === 'idle') return notice && <ModeNotice notice={notice} />;

  const { phase, mic } = session;
  const live = mic === 'live';
  const hasFace = Boolean(bot && faces.get(bot.id));
  const sttName = sttProviderLabel(speech);
  const { lead, headline, subline, shimmer, actions } = sessionStatus(session, botName, sttName);
  const warn =
    speech?.cap?.state === 'warning' ? 'You’ve used over 80% of your monthly speech limit.' : null;

  return (
    <div
      data-voice-mode={phase}
      className="mx-3 mb-1.5 flex flex-col gap-1.5 rounded-[14px] border border-border bg-background px-3 py-2 text-sm animate-rise"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <VoiceModePresence phase={phase} live={live} lead={lead} haloRef={halo} />
          <div className="flex min-w-0 flex-1 flex-col leading-tight">
            <div className="flex items-center gap-2">
              {hasFace && lead}
              <span
                role="status"
                aria-live="polite"
                className={cn(
                  'min-w-0 truncate text-sm font-medium',
                  shimmer ? 'status-band text-foreground' : 'text-foreground',
                )}
              >
                {headline}
              </span>
              <VoiceLevelMeter meterRef={meter} active={live} />
            </div>
            {subline && <span className="truncate text-xs text-muted-foreground">{subline}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <span className="hidden px-1 text-xs text-muted-foreground sm:inline">Esc</span>
          <button
            type="button"
            onClick={() => voiceMode.request(false)}
            className="ml-1 flex h-8 pointer-coarse:h-11 shrink-0 items-center gap-1.5 rounded-full bg-destructive/12 px-3 text-xs font-medium text-destructive transition-colors duration-[120ms] hover:bg-destructive/20"
          >
            <Square aria-hidden className="size-3 fill-current" strokeWidth={0} />
            Stop
          </button>
        </div>
      </div>
      {warn && <span className="text-xs text-muted-foreground">{warn}</span>}
    </div>
  );
}

function ModeNotice({ notice }: { notice: Notice }) {
  const settings = useSettingsNavigation();
  const target = notice.settings;
  return (
    <div
      role="alert"
      className="mx-3 mb-1.5 flex min-h-11 items-center gap-2 rounded-[14px] border border-border bg-background py-1.5 pr-1.5 pl-3 text-sm"
    >
      <span className="min-w-0 flex-1 text-foreground">{notice.message}</span>
      {target && (
        <button
          type="button"
          onClick={() => settings.open(target)}
          className="flex h-8 pointer-coarse:h-11 shrink-0 items-center rounded-full bg-accent px-3 text-xs font-medium text-foreground hover:bg-accent/80"
        >
          {NOTICE_ACTION[target]}
        </button>
      )}
      <button
        type="button"
        onClick={() => voiceMode.setNotice(null)}
        aria-label="Dismiss"
        className="flex size-8 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function sessionStatus(
  session: VoiceModeView['session'],
  botName: string,
  sttName: string | null,
): {
  lead: ReactNode;
  headline: string;
  subline: string | null;
  shimmer: boolean;
  actions: ReactNode;
} {
  const act = voiceModeActions;
  const { phase, mic, heard, paused, interruptible } = session;
  const live = mic === 'live';
  const dot = (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full bg-destructive animate-pulse motion-reduce:animate-none"
    />
  );

  if (phase === 'idle') {
    return {
      lead: null,
      headline: 'Starting voice mode…',
      subline: null,
      shimmer: true,
      actions: null,
    };
  }
  if (phase === 'listening' && live) {
    return {
      lead: dot,
      headline: heard ? 'Hearing you' : 'Listening',
      subline: heard
        ? 'Heard you · sends when you pause'
        : sttName
          ? `Speech via ${sttName}`
          : 'Speak naturally',
      shimmer: false,
      actions: heard ? (
        <button
          type="button"
          className="flex h-8 pointer-coarse:h-11 shrink-0 items-center rounded-full bg-foreground px-3 text-xs font-medium text-background transition-opacity duration-[120ms] hover:opacity-90"
          onClick={() => act.current?.sendNow()}
        >
          Send now
        </button>
      ) : null,
    };
  }
  if (phase === 'listening') {
    return {
      lead: null,
      headline: 'Waiting for the microphone',
      subline: null,
      shimmer: true,
      actions: null,
    };
  }
  if (phase === 'transcribing') {
    return {
      lead: null,
      headline: 'Transcribing…',
      subline: sttName ? `Via ${sttName}` : null,
      shimmer: true,
      actions: null,
    };
  }
  if (phase === 'sending') {
    return {
      lead: null,
      headline: 'Sending…',
      subline: null,
      shimmer: true,
      actions: null,
    };
  }
  if (phase === 'thinking') {
    return {
      lead: live ? dot : null,
      headline: `${botName} is thinking…`,
      subline: live ? 'I’m listening if you want to steer' : 'Reply will speak automatically',
      shimmer: true,
      actions: null,
    };
  }
  if (phase === 'speaking') {
    return {
      lead: (
        <Volume2
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      ),
      headline: `${botName} is speaking`,
      subline: interruptible && live ? 'Live · talk to interrupt' : 'Microphone off while speaking',
      shimmer: false,
      actions: (
        <>
          <button
            type="button"
            className={actionButton}
            aria-label="Rewind 15 seconds"
            onClick={() => act.current?.rewind()}
          >
            <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.75} />
            -15s
          </button>
          <button type="button" className={actionButton} onClick={() => act.current?.pause()}>
            <Pause aria-hidden className="size-3.5" strokeWidth={1.75} />
            Pause
          </button>
          <button type="button" className={actionButton} onClick={() => act.current?.skip()}>
            <SkipForward aria-hidden className="size-3.5" strokeWidth={1.75} />
            Skip
          </button>
        </>
      ),
    };
  }
  return {
    lead: (
      <Pause
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
        fill="currentColor"
      />
    ),
    headline:
      paused === 'manual'
        ? 'Paused'
        : paused === 'typing'
          ? 'Paused while typing'
          : 'Paused in background',
    subline: paused === 'typing' ? 'Mic off · resumes when box is empty' : 'Microphone is off',
    shimmer: false,
    actions:
      paused === 'manual' ? (
        <button
          type="button"
          className="flex h-8 pointer-coarse:h-11 shrink-0 items-center gap-1 rounded-full bg-foreground px-3 text-xs font-medium text-background transition-opacity duration-[120ms] hover:opacity-90"
          onClick={() => act.current?.resume()}
        >
          <Play aria-hidden className="size-3 fill-current" strokeWidth={0} />
          Resume
        </button>
      ) : null,
  };
}
