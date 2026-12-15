import { useState, type FormEvent } from 'react';
import { type VoiceProvider } from '@/voice';

export function useProviderFields(
  provider: VoiceProvider,
  busy: boolean,
  onSave: (config: Record<string, string>, token: string | undefined) => Promise<boolean>,
) {
  const initial = Object.fromEntries(
    provider.fields.map((field) => [
      field.name,
      provider.config[field.name] ?? field.default ?? '',
    ]),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [token, setToken] = useState('');
  const changed = Object.fromEntries(
    provider.fields
      .filter((field) => values[field.name] !== initial[field.name])
      .map((field) => [field.name, values[field.name] ?? '']),
  );
  const needsAddress = provider.selfHosted && !(values.baseUrl ?? '').trim();
  const dirty = Object.keys(changed).length > 0 || token.trim() !== '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const config = provider.selfHosted
      ? { ...changed, baseUrl: (values.baseUrl ?? '').trim() }
      : changed;
    const sentToken = token.trim() || undefined;
    void onSave(config, sentToken).then((saved) => {
      if (saved) setToken('');
    });
  };
  const setValue = (name: string, next: string) =>
    setValues((current) => ({ ...current, [name]: next }));
  return { values, setValue, token, setToken, needsAddress, dirty, submit };
}
