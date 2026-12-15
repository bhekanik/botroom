import { type keyStatus, type VoiceProvider } from '@/voice';
import { KeyForm } from './ProviderSetup';
import type { Change } from './provider-change';

export function ProviderCredential({
  provider,
  credential,
  status: key,
  pending,
  change,
  onRemove,
}: {
  provider: VoiceProvider;
  credential: string;
  status: ReturnType<typeof keyStatus>;
  pending: string | null;
  change: (key: string, change: Change) => Promise<boolean>;
  onRemove: () => void;
}) {
  return (
    <>
      <KeyForm
        provider={provider}
        connected={key.connected}
        last4={key.last4}
        busy={pending === 'key'}
        onSave={(value) => change('key', { kind: 'key', provider: credential, key: value })}
        onRemove={onRemove}
      />
      {key.connected && !key.readable && (
        <p className="text-sm text-destructive">
          Your saved key can’t be read. Remove it and add it again.
        </p>
      )}
    </>
  );
}
