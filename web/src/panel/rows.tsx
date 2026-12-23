import type { ReactNode } from 'react';
import { cn } from '@/lib';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription } from '@/components/ui/empty';
import { Alert, AlertDescription } from '@/components/ui/alert';

export function Section({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('flex flex-col gap-1.5', className)} aria-label={title}>
      <div className="flex min-h-5 items-center justify-between gap-2 px-1">
        <h3 className="text-xs font-medium tracking-[0.02em] text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function TextAction({
  children,
  onClick,
  disabled,
  destructive,
  type = 'button',
  ...rest
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  destructive?: boolean;
  type?: 'button' | 'submit';
  'aria-label'?: string;
  'aria-disabled'?: boolean;
}) {
  return (
    <Button
      type={type}
      onClick={onClick}
      disabled={disabled}
      {...rest}
      variant="ghost"
      size="sm"
      className={cn(
        'text-xs aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
        destructive ? 'text-destructive' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </Button>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <Empty variant="note">
      <EmptyDescription className="max-w-none">{children}</EmptyDescription>
    </Empty>
  );
}

export function LoadFailed({
  children,
  onRetry,
  retrying,
}: {
  children: ReactNode;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <Alert
      variant="destructive"
      className="flex min-h-11 items-center gap-3 border-destructive/30 bg-destructive/5 px-3.5"
    >
      <AlertDescription className="min-w-0 flex-1">{children}</AlertDescription>
      <TextAction
        onClick={() => {
          if (!retrying) onRetry();
        }}
        aria-disabled={retrying || undefined}
      >
        {retrying ? 'Trying…' : 'Try again'}
      </TextAction>
    </Alert>
  );
}
