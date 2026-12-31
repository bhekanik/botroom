import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react';
import { Pause, Play, RotateCcw, SkipForward, Square, Volume2, X } from 'lucide-react';
import { cn } from '@/lib';
import { ComposerExpansion, ComposerControls } from '@/components';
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
import { CallElapsedBadge, RealtimeCallDetails } from './RealtimeCallDetails';
import type { VoiceModeProps } from './VoiceModeEngine';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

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
  const view = useView();
  return (
    <ComposerExpansion>
      {(view.wanted || view.session.phase !== 'idle' || view.notice) && (
        <VoiceModeControls botName={botName} view={view} />
      )}
    </ComposerExpansion>
  );
}

function VoiceModeControls({
  botName,
  view,
}: {
  botName: string;
  view: ReturnType<typeof useView>;
}) {
  const { wanted, realtime, callStartedAt, toolStatus, liveTranscript, session, notice } = view;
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
    <Card
      variant="outline"
      size="none"
      data-voice-mode={phase}
      className="@container mx-3 mt-1.5 gap-1.5 bg-background px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 min-h-10 flex-1 items-center gap-2.5 @max-[592px]:basis-full">
          <VoiceModePresence phase={phase} live={live} lead={lead} haloRef={halo} />
          <div className="flex min-w-0 flex-1 flex-col leading-tight">
            <div className="flex items-center gap-2">
              {hasFace && lead}
              <span
                role="status"
                aria-live="polite"
                className={cn(
                  'min-w-0 text-sm font-medium wrap-anywhere',
                  shimmer ? 'status-band text-foreground' : 'text-foreground',
                )}
              >
                {headline}
              </span>
              {realtime && callStartedAt !== null && <CallElapsedBadge startedAt={callStartedAt} />}
              <VoiceLevelMeter meterRef={meter} active={live} />
            </div>
            {subline && (
              <span className="wrap-anywhere text-xs text-muted-foreground">{subline}</span>
            )}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div className="grid">
            <ComposerControls phase={phase}>{actions}</ComposerControls>
          </div>
          <span className="hidden px-1 text-xs text-muted-foreground @min-[608px]:inline">Esc</span>
          <Button
            data-control-return
            onClick={() => voiceMode.request(false)}
            variant="destructive"
            className="ml-1 rounded-full border-transparent bg-destructive/12 text-xs hover:bg-destructive/20 pointer-coarse:h-11"
          >
            <Square aria-hidden className="size-3 fill-current" strokeWidth={0} />
            Stop
          </Button>
        </div>
      </div>
      {realtime && (
        <RealtimeCallDetails botName={botName} toolStatus={toolStatus} turns={liveTranscript} />
      )}
      {warn && <span className="text-xs text-muted-foreground">{warn}</span>}
    </Card>
  );
}

function ModeNotice({ notice }: { notice: Notice }) {
  const settings = useSettingsNavigation();
  const target = notice.settings;
  return (
    <Card
      variant="outline"
      size="none"
      role="alert"
      className="flex-row mx-3 mt-1.5 min-h-11 items-center gap-2 bg-background py-1.5 pr-1.5 pl-3 text-sm"
    >
      <span className="min-w-0 flex-1 text-foreground">{notice.message}</span>
      {target && (
        <Button
          onClick={() => settings.open(target)}
          variant="secondary"
          className="pointer-coarse:h-11 rounded-full text-xs"
        >
          {NOTICE_ACTION[target]}
        </Button>
      )}
      <Button
        onClick={() => voiceMode.setNotice(null)}
        aria-label="Dismiss"
        variant="ghost"
        size="icon"
        className="pointer-coarse:size-11 rounded-full"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </Button>
    </Card>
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
        <Button
          variant="inverse"
          className="pointer-coarse:h-11 rounded-full text-xs"
          onClick={() => act.current?.sendNow()}
        >
          Send now
        </Button>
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
      subline: {
        closed: 'Microphone off while speaking',
        opening: 'Starting microphone…',
        live: interruptible ? 'Live · talk to interrupt' : 'Microphone on',
      }[mic],
      shimmer: false,
      actions: (
        <>
          <Button
            variant="ghost"
            className="pointer-coarse:h-11 @max-[316px]:w-11 rounded-full text-xs text-foreground"
            aria-label="Rewind 15 seconds"
            onClick={() => act.current?.rewind()}
          >
            <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span className="@max-[316px]:sr-only">-15s</span>
          </Button>
          <Button
            variant="ghost"
            className="pointer-coarse:h-11 @max-[316px]:w-11 rounded-full text-xs text-foreground"
            data-control-focus
            onClick={() => act.current?.pause()}
          >
            <Pause aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span className="@max-[316px]:sr-only">Pause</span>
          </Button>
          <Button
            variant="ghost"
            className="pointer-coarse:h-11 @max-[316px]:w-11 rounded-full text-xs text-foreground"
            onClick={() => act.current?.skip()}
          >
            <SkipForward aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span className="@max-[316px]:sr-only">Skip</span>
          </Button>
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
        <Button
          variant="inverse"
          className="pointer-coarse:h-11 rounded-full text-xs"
          data-control-focus
          onClick={() => act.current?.resume()}
        >
          <Play aria-hidden className="size-3 fill-current" strokeWidth={0} />
          Resume
        </Button>
      ) : null,
  };
}
