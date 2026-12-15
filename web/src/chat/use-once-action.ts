import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage, newActionId } from '@/data';

export type OnceAttempt = {
  phase: 'idle' | 'inflight';
  saved: { signature: string; actionId: string } | null;
};
export const idleAttempt: OnceAttempt = { phase: 'idle', saved: null };
export type OnceBegin =
  | { disposition: 'applied'; attempt: OnceAttempt; actionId: string }
  | { disposition: 'ignored'; reason: 'busy'; attempt: OnceAttempt };
export function beginOnceAttempt(
  attempt: OnceAttempt,
  signature: string,
  freshId: string,
): OnceBegin {
  if (attempt.phase === 'inflight') return { disposition: 'ignored', reason: 'busy', attempt };
  const saved =
    attempt.saved?.signature === signature ? attempt.saved : { signature, actionId: freshId };
  return {
    disposition: 'applied',
    attempt: { phase: 'inflight', saved },
    actionId: saved.actionId,
  };
}
export function reduceOnceAttempt(
  attempt: OnceAttempt,
  event: 'discard' | 'release',
): { disposition: 'applied' | 'ignored'; attempt: OnceAttempt } {
  if (event === 'discard') return { disposition: 'applied', attempt: { ...attempt, saved: null } };
  return attempt.phase === 'inflight'
    ? { disposition: 'applied', attempt: { ...attempt, phase: 'idle' } }
    : { disposition: 'ignored', attempt };
}

export type OnceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; code: string | null };

export function useOnceAction(retainOnError?: (error: unknown) => boolean) {
  const [pending, setPending] = useState(false);
  const attempt = useRef<OnceAttempt>(idleAttempt);
  const mounted = useRef(true);
  const advance = (event: 'discard' | 'release') => {
    attempt.current = reduceOnceAttempt(attempt.current, event).attempt;
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(
    async <T>(
      signature: string,
      work: (actionId: string) => Promise<T>,
      savedActionId?: string,
    ): Promise<OnceResult<T> | null> => {
      const begun = beginOnceAttempt(attempt.current, signature, savedActionId ?? newActionId());
      if (begun.disposition === 'ignored') return null;
      attempt.current = begun.attempt;
      setPending(true);
      try {
        const value = await work(begun.actionId);
        advance('discard');
        return { ok: true, value };
      } catch (error) {
        if (!(error instanceof ApiError && error.network) && !retainOnError?.(error))
          advance('discard');
        return {
          ok: false,
          error: errorMessage(error),
          code: error instanceof ApiError ? error.code : null,
        };
      } finally {
        advance('release');
        if (mounted.current) setPending(false);
      }
    },
    [retainOnError],
  );
  return { run, pending };
}
