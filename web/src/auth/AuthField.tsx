import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';

export function AuthField({
  label,
  value,
  onChange,
  endSlot,
  mono = false,
  className,
  ...rest
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  endSlot?: ReactNode;
  mono?: boolean;
} & Omit<ComponentProps<typeof InputGroupInput>, 'value' | 'onChange' | 'className'> & {
    className?: string;
  }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup className={cn('h-11', rest.readOnly && 'bg-secondary/60')}>
        <InputGroupInput
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...rest}
          className={cn(
            'px-3.5 read-only:text-muted-foreground',
            mono && 'font-mono text-sm tracking-tight',
            className,
          )}
        />
        {endSlot && (
          <InputGroupAddon align="inline-end" className="py-0 pr-1.5">
            {endSlot}
          </InputGroupAddon>
        )}
      </InputGroup>
    </div>
  );
}
