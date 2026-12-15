import { cn } from '@/lib';
import { Choose, Field, inputClass } from '@/forms';
import { type VoiceProvider } from '@/voice';

const PLACEHOLDERS = new Map([
  ['baseUrl', 'https://speech.example.com'],
  ['reachVia', '100.64.0.1'],
]);

export function ConfigField({
  id,
  field,
  value,
  busy,
  onChange,
}: {
  id: string;
  field: VoiceProvider['fields'][number];
  value: string;
  busy: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <Field label={field.label} htmlFor={id} hint={field.help}>
      {field.type === 'select' ? (
        <Choose
          id={id}
          label={field.label}
          value={value}
          options={field.options ?? []}
          onChange={onChange}
          disabled={busy}
        />
      ) : (
        <input
          id={id}
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          value={value}
          disabled={busy}
          inputMode={field.type === 'url' ? 'url' : undefined}
          placeholder={PLACEHOLDERS.get(field.name)}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            inputClass,
            (field.type === 'ip' || field.type === 'url') && 'font-mono text-sm',
          )}
        />
      )}
    </Field>
  );
}
