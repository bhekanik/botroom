import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Check, Mic, X } from 'lucide-react';
import { cn } from '@/lib';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSettingsNavigation } from '@/routes';
import { useQuery } from '@tanstack/react-query';
import { sttProviderLabel, voiceQuery } from './voice-data';
import { NOTICE_ACTION, voiceMode } from './voice-mode-store';
import { VoiceLevelMeter } from './VoiceWave';
import type { Dictation } from './use-dictation';
import { ComposerExpansion } from '@/components';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';

const clock = (total: number) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;

function micButtonMeta(
  phase: Dictation['phase'],
  voiceModeOn: boolean,
): { label: string; tip: string } {
  if (voiceModeOn)
    return {
      label: 'Dictation unavailable while voice mode is on',
      tip: 'Stop voice mode first',
    };
  if (phase === 'recording')
    return { label: 'Stop and transcribe', tip: 'Tap to finish · Esc cancels' };
  if (phase === 'transcribing') return { label: 'Transcribing', tip: 'Dictate a message' };
  if (phase === 'starting')
    return { label: 'Waiting for the microphone', tip: 'Dictate a message' };
  return { label: 'Dictate', tip: 'Dictate a message' };
}

export function MicButton({ dictation }: { dictation: Dictation }) {
  const { phase } = dictation;
  const voiceModeOn = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  const recording = phase === 'recording';
  const busy = phase === 'starting' || phase === 'transcribing';
  const { label, tip } = micButtonMeta(phase, voiceModeOn);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            onClick={() => {
              if (!busy && !voiceModeOn) dictation.toggle();
            }}
            aria-disabled={busy || voiceModeOn || undefined}
            aria-label={label}
            aria-pressed={recording}
            variant="ghost"
            size="icon-lg"
            className={cn(
              'pointer-coarse:size-11 rounded-full aria-disabled:cursor-default aria-disabled:opacity-40',
              recording
                ? 'bg-destructive/15 text-destructive hover:bg-destructive/25'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Mic
              aria-hidden
              className={cn(
                'size-[18px]',
                recording && 'fill-current',
                busy && 'animate-pulse motion-reduce:animate-none',
              )}
              strokeWidth={1.75}
            />
          </Button>
        }
      />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

export function DictationBar({ dictation }: { dictation: Dictation }) {
  return (
    <ComposerExpansion>
      {(dictation.phase !== 'idle' || dictation.notice) && (
        <DictationControls dictation={dictation} />
      )}
    </ComposerExpansion>
  );
}

function DictationControls({ dictation }: { dictation: Dictation }) {
  const { phase, notice, levelSink } = dictation;
  const meter = useRef<HTMLSpanElement>(null);
  const settings = useSettingsNavigation();
  const speech = useQuery({ ...voiceQuery, enabled: phase !== 'idle' }).data;
  const sttName = sttProviderLabel(speech);

  useEffect(() => {
    levelSink.current = (level) => meter.current?.style.setProperty('--level', level.toFixed(3));
    return () => {
      levelSink.current = null;
    };
  }, [levelSink]);

  if (phase === 'idle' && notice) {
    const target = notice.settings;
    return (
      <Alert className="mx-3 mt-1.5 flex min-h-11 w-auto items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-3">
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
          onClick={dictation.dismiss}
          aria-label="Dismiss"
          variant="ghost"
          size="icon"
          className="pointer-coarse:size-11 rounded-full"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </Button>
      </Alert>
    );
  }
  if (phase === 'idle') return null;

  const recording = phase === 'recording';
  const statusText = recording
    ? 'Listening'
    : phase === 'transcribing'
      ? 'Transcribing…'
      : 'Waiting for the microphone…';

  return (
    <Card
      variant="outline"
      size="none"
      role="region"
      aria-label="Voice dictation"
      data-dictation-bar=""
      className="@container flex-row mx-3 mt-1.5 min-h-11 flex-wrap items-center gap-1 sm:gap-2 bg-background px-2 py-1.5 text-sm"
    >
      <Button
        onClick={dictation.cancel}
        aria-label="Cancel dictation"
        variant="ghost"
        className="pointer-coarse:size-11 @min-[440px]:pointer-coarse:w-auto @min-[440px]:pointer-coarse:px-3 rounded-full text-xs"
      >
        <X aria-hidden className="size-4 sm:size-3.5" strokeWidth={1.75} />
        <span className="hidden @min-[440px]:inline">Cancel</span>
      </Button>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-1 @min-[300px]:gap-2">
        {recording && (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-destructive animate-pulse motion-reduce:animate-none"
          />
        )}
        <span
          role="status"
          aria-live="polite"
          className={cn(
            'min-w-0 text-center text-sm font-medium',
            recording ? 'text-foreground' : 'status-band text-foreground',
          )}
        >
          {statusText}
        </span>
        {recording && sttName && (
          <span className="hidden truncate text-xs text-muted-foreground @min-[440px]:inline">
            · {sttName}
          </span>
        )}
        <VoiceLevelMeter meterRef={meter} active={recording} />
        {recording && (
          <span className="tabular shrink-0 whitespace-nowrap text-xs text-muted-foreground">
            {clock(dictation.seconds)}
            <span className="hidden @min-[440px]:inline"> / {clock(dictation.maxSeconds)}</span>
          </span>
        )}
      </div>

      {recording && (
        <Button
          onClick={dictation.toggle}
          aria-label="Finish dictation and transcribe"
          variant="inverse"
          className="pointer-coarse:h-11 rounded-full text-xs"
        >
          <Check aria-hidden className="hidden size-3.5 @min-[300px]:block" strokeWidth={2} />
          Done
        </Button>
      )}
    </Card>
  );
}
