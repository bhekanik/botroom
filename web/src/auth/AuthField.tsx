import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib';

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
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <div
        className={cn(
          'flex h-11 items-center rounded-[10px] border border-border bg-background transition-colors duration-[140ms] focus-within:border-foreground/55',
          rest.readOnly && 'bg-secondary/60',
        )}
      >
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...rest}
          className={cn(
            'h-full min-w-0 flex-1 bg-transparent px-3.5 text-base text-foreground outline-none placeholder:text-muted-foreground read-only:text-muted-foreground',
            mono && 'font-mono text-sm tracking-tight',
            className,
          )}
        />
        {endSlot && <div className="flex shrink-0 items-center pr-1">{endSlot}</div>}
      </div>
    </div>
  );
}
