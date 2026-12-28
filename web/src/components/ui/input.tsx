import * as React from 'react';
import { Input as InputPrimitive } from '@ui-sdk/react/input';
import { cn } from 'cn';

function Input({ className, type, ...props }: React.ComponentProps<typeof InputPrimitive>) {
  return (
    <InputPrimitive
      type={type}
      className={cn(
        'h-9 w-full min-w-0 rounded-lg border border-input bg-background/60 px-3 py-1 text-base font-normal text-foreground transition-[color,border-color,box-shadow] duration-[120ms] outline-none file:mr-2 file:inline-flex file:h-6 file:rounded-md file:border-0 file:bg-accent file:px-2.5 file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 pointer-coarse:text-[16px]',
        className,
      )}
      {...props}
    />
  );
}

function HiddenFileInput(
  props: Omit<React.ComponentProps<typeof InputPrimitive>, 'type' | 'className' | 'tabIndex'>,
) {
  return <InputPrimitive {...props} type="file" tabIndex={-1} className="sr-only" />;
}

export { HiddenFileInput, Input };
