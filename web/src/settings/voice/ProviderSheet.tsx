import { useState } from 'react';
import { InlineError, PanelSheet } from '@/forms';
import { type VoiceProvider, type VoiceSettings } from '@/voice';
import { ProviderSetupSection } from './ProviderSetupSection';
import { ProviderStatus } from './ProviderStatus';
import { ProviderUse } from './ProviderUse';
import { RemoveProviderDialog } from './RemoveProviderDialog';
import type { Change } from './provider-change';

type Props = {
  provider: VoiceProvider | null;
  data: VoiceSettings;
  onClose: () => void;
  change: (key: string, change: Change) => Promise<boolean>;
  pending: string | null;
  error: string | null;
};

export function ProviderSheet({ provider, data, onClose, change, pending, error }: Props) {
  return (
    <PanelSheet
      open={provider !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={provider?.label ?? 'Voice provider'}
      description={provider ? provider.price : undefined}
    >
      {provider && (
        <Body
          key={provider.id}
          provider={provider}
          data={data}
          change={change}
          pending={pending}
          error={error}
        />
      )}
    </PanelSheet>
  );
}

function Body({
  provider,
  data,
  change,
  pending,
  error,
}: Omit<Props, 'onClose' | 'provider'> & { provider: VoiceProvider }) {
  const [removing, setRemoving] = useState(false);
  const usable = provider.state === 'ready' || provider.state === 'offline';
  return (
    <div className="flex flex-col gap-5">
      <ProviderStatus provider={provider} />
      {usable && <ProviderUse provider={provider} busy={!!pending} change={change} />}
      {(!provider.builtIn || provider.fields.length > 0) && (
        <ProviderSetupSection
          provider={provider}
          data={data}
          pending={pending}
          change={change}
          onRemove={() => setRemoving(true)}
        />
      )}
      <InlineError message={error} />
      <RemoveProviderDialog
        provider={provider}
        open={removing}
        onOpenChange={setRemoving}
        change={change}
      />
    </div>
  );
}
