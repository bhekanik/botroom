import type { ReactNode } from 'react';
import type { ComputerEnrollment } from '../../../contracts/generated/api-types.generated.ts';
import { CopyButton, InlineError, StatusDot } from '@/forms';
import { Card } from '@/components/ui/card';

function breakable(url: string): ReactNode[] {
  return url
    .split('/')
    .flatMap((part, index) => (index ? ['/', <wbr key={index} />, part] : [part]));
}

export function CommandBox({
  enrollment,
  installUrl,
  command,
  pending,
  expired,
  waiting,
  remaining,
  error,
}: {
  enrollment: ComputerEnrollment | null;
  installUrl: string;
  command: string;
  pending: boolean;
  expired: boolean;
  waiting: boolean;
  remaining: number;
  error: string | null;
}) {
  const minutes = Math.floor(remaining / 60_000),
    seconds = Math.floor((remaining % 60_000) / 1000);
  return (
    <div className="flex flex-col gap-2">
      <Card variant="muted" size="none" className="flex-row items-start gap-2 p-3">
        <code
          aria-label="Command to run"
          className="min-w-0 flex-1 px-1 py-1 font-mono text-[13px] leading-5 [overflow-wrap:break-word]"
        >
          {enrollment ? (
            <>
              curl -fsSL {breakable(installUrl)}{' '}
              <span className="whitespace-nowrap">| sh -s -- {enrollment.code}</span>
            </>
          ) : pending ? (
            'Making a one-use code…'
          ) : (
            '—'
          )}
        </code>
        {enrollment && !expired && (
          <CopyButton value={command} label="Copy command" className="size-8" />
        )}
      </Card>
      <div
        className="flex items-center gap-2 px-1 text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {waiting && (
          <>
            <StatusDot tone="attention" />
            <span>
              Waiting for the computer · code expires in{' '}
              <span className="tabular">
                {minutes}:{String(seconds).padStart(2, '0')}
              </span>
            </span>
          </>
        )}
        {expired && <span className="text-foreground">This code expired. Get a new one.</span>}
      </div>
      <InlineError message={error} />
    </div>
  );
}
