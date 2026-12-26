import { useState } from 'react';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { BotroomIcon } from '@/components';
import { ApiError } from '@/data';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';

function errorDetails(
  error: unknown,
  now = new Date(),
  path = typeof window === 'undefined' ? '' : window.location.pathname,
): string {
  const problem = error instanceof Error ? error : null;
  return [
    'Botroom error',
    `Time: ${now.toISOString()}`,
    `Page: ${path}`,
    `Message: ${problem?.message || String(error ?? 'Unknown error')}`,
    ...(error instanceof ApiError && error.detail ? [`Server: ${error.detail}`] : []),
    ...(problem?.stack ? ['', problem.stack] : []),
  ].join('\n');
}

export function CopyErrorDetails({
  error,
  size = 'default',
}: {
  error: unknown;
  size?: 'default' | 'lg';
}) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const details = errorDetails(error);
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  };
  return (
    <>
      <Button
        onClick={() => void copyDetails()}
        variant="outline"
        size={size}
        className={cn(size === 'lg' && 'text-base')}
      >
        {copy === 'copied' ? 'Copied' : 'Copy error details'}
      </Button>
      <p aria-live="polite" className="sr-only">
        {copy === 'copied' ? 'Error details copied' : ''}
      </p>
      {copy === 'manual' && (
        <Textarea
          readOnly
          value={details}
          aria-label="Error details"
          rows={6}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-2 max-w-md basis-full font-mono text-xs text-muted-foreground"
        />
      )}
    </>
  );
}

export function CrashPage({ error }: ErrorComponentProps) {
  return (
    <main
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-4 text-center"
    >
      <BotroomIcon size={44} variant="app" decorative className="mb-1" />
      <h1 className="text-xl font-semibold">Botroom hit a problem</h1>
      <p className="max-w-md text-base text-muted-foreground">
        {(error instanceof Error && error.message) || 'Something on this page failed to load.'} Your
        bots keep working.
      </p>
      <div className="mt-2 flex max-w-md flex-wrap justify-center gap-2">
        <Button onClick={() => window.location.reload()} size="lg" className="text-base">
          Reload
        </Button>
        <a href="/" className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'text-base')}>
          Go to Botroom
        </a>
        <CopyErrorDetails error={error} size="lg" />
      </div>
    </main>
  );
}
