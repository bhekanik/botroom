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
          <button
            type="button"
            onClick={() => {
              if (!busy && !voiceModeOn) dictation.toggle();
            }}
            aria-disabled={busy || voiceModeOn || undefined}
            aria-label={label}
            aria-pressed={recording}
            className={cn(
              'flex size-9 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-[120ms] aria-disabled:cursor-default aria-disabled:opacity-40',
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
          </button>
        }
      />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

export function DictationBar({ dictation }: { dictation: Dictation }) {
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
          onClick={dictation.dismiss}
          aria-label="Dismiss"
          className="flex size-8 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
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
    <div
      role="region"
      aria-label="Voice dictation"
      data-dictation-bar=""
      className="mx-3 mb-1.5 flex min-h-11 flex-wrap items-center gap-2 rounded-[14px] border border-border bg-background px-2 py-1.5 text-sm animate-rise"
    >
      <button
        type="button"
        onClick={dictation.cancel}
        aria-label="Cancel dictation"
        className="flex h-8 pointer-coarse:size-11 sm:pointer-coarse:w-auto sm:pointer-coarse:px-3 shrink-0 items-center justify-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
      >
        <X aria-hidden className="size-4 sm:size-3.5" strokeWidth={1.75} />
        <span className="hidden sm:inline">Cancel</span>
      </button>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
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
            'shrink-0 text-sm font-medium',
            recording ? 'text-foreground' : 'status-band text-foreground',
          )}
        >
          {statusText}
        </span>
        {recording && sttName && (
          <span className="hidden text-xs text-muted-foreground sm:inline">· {sttName}</span>
        )}
        <VoiceLevelMeter meterRef={meter} active={recording} />
        {recording && (
          <span className="tabular shrink-0 whitespace-nowrap text-xs text-muted-foreground">
            {clock(dictation.seconds)}
            <span className="hidden sm:inline"> / {clock(dictation.maxSeconds)}</span>
          </span>
        )}
      </div>

      {recording && (
        <button
          type="button"
          onClick={dictation.toggle}
          aria-label="Finish dictation and transcribe"
          className="flex h-8 pointer-coarse:h-11 shrink-0 items-center gap-1 rounded-full bg-foreground px-3 text-xs font-medium text-background transition-opacity duration-[120ms] hover:opacity-90"
        >
          <Check aria-hidden className="size-3.5" strokeWidth={2} />
          Done
        </button>
      )}
    </div>
  );
}
