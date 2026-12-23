import { Field } from '@/forms';
import { Input } from '@/components/ui/input';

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
      <Input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        maxLength={300}
        value={value}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
