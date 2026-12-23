import * as React from 'react';
import { cn } from 'cn';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'block w-full min-w-0 resize-none rounded-lg border border-input bg-background/60 px-3 py-2 text-base font-normal text-foreground transition-[color,border-color,box-shadow] duration-[120ms] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 pointer-coarse:text-[16px]',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
