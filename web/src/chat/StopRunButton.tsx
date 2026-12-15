import { useState } from 'react';
import { Square } from 'lucide-react';
import { ApiError, stopRun } from '@/data';
import { useOnceAction } from './use-once-action';

export function StopRunButton({
  runId,
  label = 'Stop working',
  retry,
  refresh,
}: {
  runId: string;
  label?: string;
  retry?: { operationId: string; expectedRevision?: number } | null;
  refresh: () => Promise<void>;
}) {
  const { run, pending } = useOnceAction(
    (error) => !(error instanceof ApiError) || (error.status ?? 0) >= 500,
  );
  const [problem, setProblem] = useState('');
  const [finished, setFinished] = useState<{ runId: string; operationId: string } | null>(null);
  const message = problem || (!pending && retry ? 'Stop didn’t finish.' : '');
  const stop = async () => {
    setProblem('');
    const result = await run(
      retry ? `${runId}:${retry.operationId}` : runId,
      async (operationId) => {
        const receipt = await stopRun({
          runId,
          operationId,
          expectedRevision: retry?.expectedRevision,
        });
        if (receipt.status === 'cancellation_requested' || receipt.status === 'already_terminal')
          setFinished({ runId, operationId });
        await refresh().catch(() => {});
        return receipt;
      },
      retry?.operationId,
    );
    if (result && !result.ok) {
      setProblem(result.error);
      await refresh().catch(() => {});
    }
  };

  if (
    finished !== null &&
    finished.runId === runId &&
    (!retry || retry.operationId === finished.operationId)
  )
    return null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2">
      <button
        type="button"
        onClick={() => void stop()}
        aria-label={pending || message ? undefined : label}
        aria-busy={pending}
        disabled={pending}
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-60"
      >
        <Square aria-hidden className="size-2.5 fill-current" strokeWidth={0} />
        {pending ? 'Stopping…' : message ? 'Try Stop again' : 'Stop'}
      </button>
      {message && (
        <span role="alert" className="min-w-0 break-words text-sm text-destructive">
          {message}
        </span>
      )}
    </div>
  );
}
