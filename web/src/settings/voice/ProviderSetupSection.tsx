import { cn } from '@/lib';
import { destructiveButton, useOwnerName } from '@/forms';
import { keyStatus, type VoiceProvider, type VoiceSettings } from '@/voice';
import { ProviderCredential } from './ProviderCredential';
import { FieldsForm } from './ProviderFields';
import { GetAKey } from './ProviderSetup';
import type { Change } from './provider-change';

export function ProviderSetupSection({
  provider,
  data,
  pending,
  change,
  onRemove,
}: {
  provider: VoiceProvider;
  data: VoiceSettings;
  pending: string | null;
  change: (key: string, change: Change) => Promise<boolean>;
  onRemove: () => void;
}) {
  const busy = !!pending;
  const credential = provider.credential;
  const key = credential ? keyStatus(data, credential) : null;
  const configured = provider.selfHosted
    ? typeof provider.config.baseUrl === 'string' && provider.config.baseUrl !== ''
    : !!key?.connected;
  return (
    <section aria-label="Set up" className="flex flex-col gap-4">
      <h3 className="text-sm font-medium">Set up</h3>
      {key?.usingHouseholdKey && !key.connected && <HouseholdKeyNote provider={provider} />}
      <GetAKey provider={provider} />
      {credential && !provider.selfHosted && key && (
        <ProviderCredential
          provider={provider}
          credential={credential}
          status={key}
          pending={pending}
          change={change}
          onRemove={onRemove}
        />
      )}
      <FieldsForm
        provider={provider}
        busy={pending === 'provider'}
        tokenSaved={!!key?.connected}
        onSave={(config, token) =>
          change('provider', {
            kind: 'provider',
            provider: provider.id,
            config,
            ...(token ? { token } : {}),
          })
        }
      />
      {configured && provider.selfHosted && (
        <button
          type="button"
          className={cn(destructiveButton, 'w-fit')}
          disabled={busy}
          onClick={onRemove}
        >
          Forget this server
        </button>
      )}
    </section>
  );
}

function HouseholdKeyNote({ provider }: { provider: VoiceProvider }) {
  const owner = useOwnerName();
  return (
    <p className="text-sm text-foreground">
      Using {owner}’s {provider.credentialLabel?.toLowerCase() ?? 'key'} until you add your own.{' '}
      {owner} sees how many calls and what they cost, never what you said.
    </p>
  );
}
