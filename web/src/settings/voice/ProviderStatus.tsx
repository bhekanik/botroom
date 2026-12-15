import { StatusDot } from '@/forms';
import {
  PRIVACY_LABEL,
  STATE_LABEL,
  STATE_TONE,
  providerState,
  privacyStatus,
  type VoiceProvider,
} from '@/voice';

export function ProviderStatus({ provider }: { provider: VoiceProvider }) {
  return (
    <section aria-label="Status" className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-base" data-provider-state={provider.state}>
        <StatusDot tone={STATE_TONE[providerState(provider.state)]} />
        {STATE_LABEL[providerState(provider.state)]}
        {provider.isDefault && (
          <span className="rounded-full bg-accent px-2 py-0.5 text-xs">Default</span>
        )}
        {provider.isFallback && (
          <span className="rounded-full bg-accent px-2 py-0.5 text-xs">Fallback</span>
        )}
      </p>
      {provider.reason && <p className="text-sm text-muted-foreground">{provider.reason}</p>}
      <p className="text-sm text-muted-foreground">
        <span className="text-foreground">
          {PRIVACY_LABEL[privacyStatus(provider.privacy.status)]}.
        </span>{' '}
        {provider.privacy.note}
      </p>
      {provider.deprecation && (
        <p className="text-sm text-foreground">
          {provider.deprecation}. Keep it only for as long as it works.
        </p>
      )}
      {provider.languages && <p className="text-sm text-muted-foreground">{provider.languages}</p>}
    </section>
  );
}
