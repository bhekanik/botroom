import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { conflictLine, errorMessage } from '@/data';
import { useLive } from '@/live';
import { useWorkspace } from '@/workspace-context';
import {
  acceptedVerb,
  idleSubmission,
  reduceSubmission,
  type Submission,
  type SubmissionEvent,
} from './decision-submission';

const submissions = new Map<string, Submission>();
const submission = (key: string) => submissions.get(key) ?? idleSubmission;
function submit(key: string, event: SubmissionEvent): boolean {
  const outcome = reduceSubmission(submission(key), event);
  if (outcome.disposition !== 'applied') return false;
  if (outcome.submission.busy || outcome.submission.accepted)
    submissions.set(key, outcome.submission);
  else submissions.delete(key);
  return true;
}
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  for (const l of listeners) l();
};
const firstSeen = new Map<string, number>();
export function dwellMs(id: string): number {
  const at = firstSeen.get(id);
  return at === undefined ? 0 : Math.max(0, Math.round(Date.now() - at));
}

export function useDecision(
  key: string,
  { recoverOnError = false }: { recoverOnError?: boolean } = {},
) {
  const { refresh } = useWorkspace();
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => version,
  );
  const [problem, setProblem] = useState('');
  const run = useCallback(
    async (action: () => Promise<unknown>, verb?: string): Promise<boolean> => {
      if (!submit(key, { type: 'begin' })) return false;
      emit();
      setProblem('');
      try {
        await action();
        submit(key, { type: 'accept', ...(verb ? { verb } : {}), at: Date.now() });
        emit();
        await refresh();
        return true;
      } catch (error) {
        const conflict = conflictLine(error);
        setProblem(conflict ?? errorMessage(error));
        if (conflict || recoverOnError) void refresh().catch(() => {});
        return false;
      } finally {
        submit(key, { type: 'end' });
        emit();
      }
    },
    [key, refresh, recoverOnError],
  );
  const local = submission(key);
  return {
    busy: local.busy,
    problem,
    setProblem,
    run,
    dwell: () => dwellMs(key),
    accepted: acceptedVerb(local, Date.now()),
  };
}

export function useDecisionsHeld(): boolean {
  const { status, offline, catchingUp } = useLive();
  return status === 'down' || offline || catchingUp;
}
export const HELD_REASON = 'Reconnecting…';

export function resetDecisions() {
  submissions.clear();
  firstSeen.clear();
  emit();
}

export function useDecisionSeen(id: string, decidable: boolean) {
  useEffect(() => {
    if (!decidable || firstSeen.has(id)) return;
    const mark = () => {
      if (!firstSeen.has(id)) firstSeen.set(id, Date.now());
    };
    if (document.hasFocus()) {
      mark();
      return;
    }
    window.addEventListener('focus', mark, { once: true });
    return () => window.removeEventListener('focus', mark);
  }, [id, decidable]);
}
