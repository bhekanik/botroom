import { useId } from 'react';
import { type VoiceProvider } from '@/voice';
import { ConfigField } from './ProviderConfigField';
import { FieldsActions } from './ProviderFieldsActions';
import { TokenField } from './ProviderTokenField';
import { useProviderFields } from './use-provider-fields';

export function FieldsForm({
  provider,
  busy,
  onSave,
  tokenSaved,
}: {
  provider: VoiceProvider;
  busy: boolean;
  tokenSaved: boolean;
  onSave: (config: Record<string, string>, token: string | undefined) => Promise<boolean>;
}) {
  const form = useProviderFields(provider, busy, onSave);
  const base = useId();
  if (!provider.fields.length) return null;
  return (
    <form onSubmit={form.submit} className="flex flex-col gap-3" aria-label="Settings">
      {provider.fields.map((field) => (
        <ConfigField
          key={field.name}
          id={`${base}-${field.name}`}
          field={field}
          value={form.values[field.name] ?? ''}
          busy={busy}
          onChange={(next) => form.setValue(field.name, next)}
        />
      ))}
      {provider.optionalCredential && provider.tokenHelp && (
        <TokenField
          id={`${base}-token`}
          label={provider.tokenHelp}
          saved={tokenSaved}
          value={form.token}
          busy={busy}
          onChange={form.setToken}
        />
      )}
      <FieldsActions
        selfHosted={!!provider.selfHosted}
        busy={busy}
        dirty={form.dirty}
        needsAddress={!!form.needsAddress}
      />
    </form>
  );
}
