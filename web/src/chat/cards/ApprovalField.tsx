import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function Field({
  label,
  value,
  onChange,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
}) {
  return (
    <Label className="flex-col items-stretch gap-1.5">
      {label}
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        maxLength={maxLength}
      />
    </Label>
  );
}
