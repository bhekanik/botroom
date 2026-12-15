import { Check, LoaderCircle, Mic, Square, Volume2 } from 'lucide-react';
import { cn } from '@/lib';
import { quietButton } from '@/forms';
import { type VoiceProvider } from '@/voice';
import { useProviderTest } from './use-provider-test';

type Test = ReturnType<typeof useProviderTest>;

export function ProviderTestPanel({ provider, busy }: { provider: VoiceProvider; busy: boolean }) {
  const test = useProviderTest(provider);
  const recording = test.phase === 'recording';
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Test">
      <div className="flex flex-wrap items-center gap-2">
        {recording ? (
          <button
            type="button"
            className={cn(quietButton, 'flex items-center gap-1.5')}
            onClick={test.stopRecording}
          >
            <Square aria-hidden className="size-3 fill-current" strokeWidth={0} />
            Stop and transcribe
          </button>
        ) : (
          <StartTest test={test} tts={provider.kind === 'tts'} busy={busy} />
        )}
        {recording && (
          <span className="text-sm text-muted-foreground" role="status">
            Listening. Say a short sentence.
          </span>
        )}
      </div>
      {test.result && <TestResult result={test.result} />}
    </div>
  );
}

function StartTest({ test, tts, busy }: { test: Test; tts: boolean; busy: boolean }) {
  const working = test.phase === 'working';
  const Idle = tts ? Volume2 : Mic;
  const Icon = working ? LoaderCircle : Idle;
  const idle = tts ? 'Test: read a phrase' : 'Test: record a clip';
  return (
    <button
      type="button"
      className={cn(quietButton, 'flex items-center gap-1.5')}
      disabled={busy || working}
      onClick={() => void (tts ? test.speak() : test.record())}
    >
      <Icon aria-hidden className={cn('size-3.5', working && 'animate-spin')} strokeWidth={1.75} />
      {working ? 'Testing…' : idle}
    </button>
  );
}

function TestResult({ result }: { result: NonNullable<Test['result']> }) {
  return (
    <p
      role={result.ok ? 'status' : 'alert'}
      className={cn(
        'flex items-start gap-1.5 text-sm wrap-anywhere',
        result.ok ? 'text-foreground' : 'text-destructive',
      )}
    >
      {result.ok && <Check aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />}
      {result.message}
    </p>
  );
}
