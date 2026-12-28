import { useRef, useState } from 'react';
import { Square } from 'lucide-react';
import { ApiError, stopRun, unexplained } from '@/data';
import { ComposerControls, DismissButton } from '@/components';
import { dismiss } from '@/lib';
import { stopRetryKey } from './stop-retry';
import { useOnceAction } from './use-once-action';
import { Button } from '@/components/ui/button';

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
  const reason = useRef('');
  const { run, pending } = useOnceAction((error) => {
    const plain = error instanceof ApiError && !error.network && !unexplained(error);
    reason.current = plain ? error.message : 'Stop didn’t go through.';
    return !(error instanceof ApiError) || (error.status ?? 0) >= 500;
  });
  const [problem, setProblem] = useState('');
  const [finished, setFinished] = useState<{
    runId: string;
    operationId: string;
  } | null>(null);
  const message = problem || (!pending && retry ? 'Stop didn’t finish.' : '');
  const dismissProblem = () => {
    setProblem('');
    if (retry) dismiss(stopRetryKey(retry.operationId));
  };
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
      setProblem(reason.current || result.error);
      await refresh().catch(() => {});
    }
  };

  const done =
    finished !== null &&
    finished.runId === runId &&
    (!retry || retry.operationId === finished.operationId);

  return (
    <ComposerControls className="flex min-w-0 flex-wrap items-center gap-x-2">
      {!done && (
        <>
          <Button
            onClick={() => void stop()}
            aria-label={pending || message ? undefined : label}
            aria-busy={pending}
            disabled={pending}
            variant="ghost"
            className="rounded-full px-2 pointer-coarse:h-11"
          >
            <Square aria-hidden className="size-2.5 fill-current" strokeWidth={0} />
            {pending ? 'Stopping…' : message ? 'Try Stop again' : 'Stop'}
          </Button>
          {message && (
            <span role="alert" className="min-w-0 break-words text-sm text-destructive">
              {message}
            </span>
          )}
          {message && <DismissButton label="Dismiss Stop problem" onClick={dismissProblem} />}
        </>
      )}
    </ComposerControls>
  );
}
