import * as React from 'react';
import * as ToastPrimitive from '@ui-sdk/react/toast';
import { cn } from 'cn';

function ToastRegion({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.ToastRegion>) {
  return (
    <ToastPrimitive.ToastRegion
      side="top"
      align="center"
      expanded
      className={cn(
        'pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+5rem)] bottom-auto m-0 [translate:none] flex w-auto flex-col items-center gap-2 overflow-visible border-0 bg-transparent px-4 py-0 outline-none',
        className,
      )}
      {...props}
    />
  );
}

function Toast({ className, ...props }: React.ComponentProps<typeof ToastPrimitive.Toast>) {
  return (
    <ToastPrimitive.Toast
      className={cn(
        'animate-rise pointer-events-auto flex min-h-10 max-w-full items-center gap-3 rounded-[20px] bg-foreground py-1.5 pr-1.5 pl-4 text-sm text-background shadow-float outline-none [translate:var(--toast-swipe-x,0px)_var(--toast-swipe-y,0px)] focus-visible:ring-3 focus-visible:ring-ring/60 data-ending-style:opacity-0 motion-safe:transition-opacity motion-safe:duration-[120ms]',
        className,
      )}
      {...props}
    />
  );
}

function ToastTitle({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.ToastTitle>) {
  return <ToastPrimitive.ToastTitle className={cn('min-w-0', className)} {...props} />;
}

function ToastAction({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.ToastAction>) {
  return (
    <ToastPrimitive.ToastAction
      className={cn(
        'h-7 shrink-0 rounded-full px-3 font-medium text-background/90 transition-colors duration-[120ms] hover:bg-background/15 focus-visible:outline-2',
        className,
      )}
      {...props}
    />
  );
}

export { Toast, ToastAction, ToastRegion, ToastTitle };
