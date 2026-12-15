import { useState } from 'react';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { BotroomIcon } from '@/components';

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
    ...(problem?.stack ? ['', problem.stack] : []),
  ].join('\n');
}

export function CopyErrorDetails({ error, className }: { error: unknown; className: string }) {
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
      <button type="button" onClick={() => void copyDetails()} className={className}>
        {copy === 'copied' ? 'Copied' : 'Copy error details'}
      </button>
      <p aria-live="polite" className="sr-only">
        {copy === 'copied' ? 'Error details copied' : ''}
      </p>
      {copy === 'manual' && (
        <textarea
          readOnly
          value={details}
          aria-label="Error details"
          rows={6}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-2 w-full max-w-md basis-full resize-none rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-xs text-muted-foreground"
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
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-9 rounded-[8px] bg-primary px-4 text-base font-medium text-primary-foreground"
        >
          Reload
        </button>
        <a
          href="/"
          className="inline-flex h-9 items-center rounded-[8px] border border-border px-4 text-base"
        >
          Go to Botroom
        </a>
        <CopyErrorDetails
          error={error}
          className="h-9 rounded-[8px] border border-border px-4 text-base"
        />
      </div>
    </main>
  );
}
