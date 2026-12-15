import type { ReactNode } from 'react';
import { cn } from '@/lib';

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
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      {...rest}
      className={cn(
        'h-7 shrink-0 rounded-[6px] px-2 text-xs font-medium transition-colors duration-[120ms] hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent aria-disabled:opacity-40 aria-disabled:hover:bg-transparent',
        destructive ? 'text-destructive' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[12px] border border-dashed border-border/70 px-3.5 py-2.5 text-sm text-muted-foreground">
      {children}
    </p>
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
    <div
      role="alert"
      className="flex min-h-11 items-center gap-3 rounded-[12px] border border-destructive/30 bg-destructive/5 px-3.5 py-2"
    >
      <span className="min-w-0 flex-1 text-sm text-destructive">{children}</span>
      <TextAction
        onClick={() => {
          if (!retrying) onRetry();
        }}
        aria-disabled={retrying || undefined}
      >
        {retrying ? 'Trying…' : 'Try again'}
      </TextAction>
    </div>
  );
}
