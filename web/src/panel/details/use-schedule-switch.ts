import { useRef, useState } from 'react';
import {
  ApiError,
  errorMessage,
  unexplained,
  enableSchedule,
  runSchedule,
  skipSchedule,
  snoozeSchedule,
  type Schedule,
} from '@/data';
import { useToast } from '@/components';
import { useBusyAction as useAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';

export type ScheduleFailure =
  | { kind: 'run'; message: string }
  | { kind: 'switch'; next: boolean; reason: string | null };

function scheduleSwitchReason(error: Error): string | null {
  if (!(error instanceof ApiError) || error.network || unexplained(error)) return null;
  return error.message || null;
}

export function useScheduleSwitch(schedule: Schedule) {
  const [failure, setFailure] = useState<ScheduleFailure | null>(null);
  const toggling = useAction();
  const running = useAction();
  const rescheduling = useAction();
  const enabled = useOptimisticEnabled(schedule.enabled, toggling.busy);
  const { refresh } = useWorkspace();
  const toast = useToast();
  const toggle = async (next: boolean) => {
    setFailure(null);
    enabled.want(next);
    const failed = await toggling.run(async (): Promise<{ problem: Error } | null> => {
      try {
        await enableSchedule(schedule.id, next).catch((reason) => {
          void refresh().catch(() => {});
          throw reason;
        });
        await refresh();
        return null;
      } catch (problem) {
        return { problem: problem instanceof Error ? problem : new Error(errorMessage(problem)) };
      }
    });
    if (failed) {
      enabled.want(null);
      setFailure({ kind: 'switch', next, reason: scheduleSwitchReason(failed.problem) });
    }
  };
  const runOnce = useRunNow(schedule.id, setFailure);
  const snooze = (minutes: 15 | 30 | 60) =>
    void rescheduling.run(async () => {
      setFailure(null);
      try {
        await snoozeSchedule(schedule.id, minutes);
        await refresh();
        toast.show(`Snoozed ${minutes} minutes.`);
      } catch (problem) {
        setFailure({
          kind: 'run',
          message: problem instanceof ApiError ? problem.message : 'Couldn’t snooze this schedule.',
        });
      }
    });
  const skipNext = () =>
    void rescheduling.run(async () => {
      setFailure(null);
      try {
        await skipSchedule(schedule.id);
        await refresh();
        toast.show('Skipped next occurrence.');
      } catch (problem) {
        setFailure({
          kind: 'run',
          message:
            problem instanceof ApiError ? problem.message : 'Couldn’t skip the next occurrence.',
        });
      }
    });
  return {
    enabled: enabled.shown,
    failure,
    dismissFailure: () => setFailure(null),
    toggle,
    runNow: () => void running.run(runOnce),
    snooze,
    skipNext,
    toggling: toggling.busy,
    running: running.busy,
    rescheduling: rescheduling.busy,
  };
}

function useOptimisticEnabled(actual: boolean, busy: boolean) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  if (wanted !== null && wanted === actual && !busy) setWanted(null);
  return { shown: wanted ?? actual, want: setWanted };
}

function useRunNow(scheduleId: string, setFailure: (failure: ScheduleFailure | null) => void) {
  const toast = useToast();
  const operation = useRef<string | null>(null);
  return async () => {
    const operationId = (operation.current ??= crypto.randomUUID());
    setFailure(null);
    try {
      await runSchedule(scheduleId, operationId);
      operation.current = null;
      toast.show('Run requested.');
    } catch (problem) {
      if (problem instanceof ApiError && problem.outcome === 'not_accepted') {
        operation.current = null;
        setFailure({ kind: 'run', message: `Couldn’t run it now. ${problem.message}` });
      } else {
        setFailure({
          kind: 'run',
          message: 'Couldn’t confirm the run. Press Run now to check the same request.',
        });
      }
    }
  };
}
