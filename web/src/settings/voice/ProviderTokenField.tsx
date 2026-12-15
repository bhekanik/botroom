import { Field, inputClass } from '@/forms';

export function TokenField({
  id,
  label,
  saved,
  value,
  busy,
  onChange,
}: {
  id: string;
  label: string;
  saved: boolean;
  value: string;
  busy: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <Field
      label={label}
      htmlFor={id}
      hint={saved ? 'A token is saved. Type a new one to replace it.' : undefined}
    >
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        maxLength={300}
        value={value}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
      />
    </Field>
  );
}
