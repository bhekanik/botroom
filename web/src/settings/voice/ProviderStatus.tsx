import { StatusDot } from '@/forms';
import {
  PRIVACY_LABEL,
  STATE_LABEL,
  STATE_TONE,
  providerState,
  privacyStatus,
  type VoiceProvider,
} from '@/voice';
import { Badge } from '@/components/ui/badge';

export function ProviderStatus({ provider }: { provider: VoiceProvider }) {
  return (
    <section aria-label="Status" className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-base" data-provider-state={provider.state}>
        <StatusDot tone={STATE_TONE[providerState(provider.state)]} />
        {STATE_LABEL[providerState(provider.state)]}
        {provider.isDefault && (
          <Badge variant="secondary" className="bg-accent">
            Default
          </Badge>
        )}
        {provider.isFallback && (
          <Badge variant="secondary" className="bg-accent">
            Fallback
          </Badge>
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
