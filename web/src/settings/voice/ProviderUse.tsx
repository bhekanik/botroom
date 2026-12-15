import { primaryButton, quietButton } from '@/forms';
import { type VoiceProvider } from '@/voice';
import { ProviderTestPanel } from './ProviderTestPanel';
import type { Change } from './provider-change';

export function ProviderUse({
  provider,
  busy,
  change,
}: {
  provider: VoiceProvider;
  busy: boolean;
  change: (key: string, change: Change) => Promise<boolean>;
}) {
  const role =
    provider.kind === 'tts' ? 'ttsEngine' : provider.kind === 'stt' ? 'sttProvider' : 'callEngine';
  const fallbackKey =
    provider.kind === 'tts'
      ? 'ttsFallback'
      : provider.kind === 'stt'
        ? 'sttFallback'
        : 'callFallback';
  return (
    <section aria-label="Use this provider" className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryButton}
          disabled={busy || provider.isDefault}
          onClick={() =>
            void change('default', { kind: 'settings', body: { [role]: provider.id } })
          }
        >
          {provider.isDefault ? 'Default' : 'Make default'}
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={busy || provider.isDefault}
          onClick={() =>
            void change('fallback', {
              kind: 'settings',
              body: { [fallbackKey]: provider.isFallback ? null : provider.id },
            })
          }
        >
          {provider.isFallback ? 'Stop using as fallback' : 'Use as fallback'}
        </button>
      </div>
      {provider.kind !== 'call' && <ProviderTestPanel provider={provider} busy={busy} />}
      <p className="text-sm text-muted-foreground">
        {provider.kind === 'call'
          ? 'The default handles live bot calls with low-latency streaming audio and barge-in. If it can’t connect, the fallback is tried.'
          : provider.kind === 'tts'
            ? 'The default reads replies aloud and speaks in voice mode. If it fails, the fallback is tried; a server of your own that is offline falls back to the browser voice.'
            : 'The default hears dictation and voice mode. If it fails, the fallback is tried.'}
      </p>
    </section>
  );
}
