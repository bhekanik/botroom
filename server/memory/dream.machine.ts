import { setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export const dreamJobStatuses = [
  'running',
  'interrupted',
  'partial',
  'recovery_waiting',
  'expired',
  'completed',
  'no-op',
  'stopped',
  'conflicted',
] as const;
type Status = (typeof dreamJobStatuses)[number];

export type DreamJobEvent =
  | { type: 'start' }
  | { type: 'interrupt' }
  | { type: 'reconcile'; planSaved: boolean; pastDeadline: boolean }
  | { type: 'resume' }
  | { type: 'expire' }
  | { type: 'stop' }
  | { type: 'fail'; outcome: 'expired' | 'conflicted' | 'partial' }
  | { type: 'finish'; effects: boolean };

type Ignore = 'stale' | 'no_plan';
export type DreamJobDecision =
  | { disposition: 'applied'; status: Status }
  | { disposition: 'ignored'; reason: Ignore }
  | { disposition: 'refused'; reason: 'unknown_status' };

const model = setup({
  types: {} as { events: DreamJobEvent },
  actions: {
    applied: () => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
  },
  guards: {
    noSavedPlan: ({ event }) => event.type === 'reconcile' && !event.planSaved,
    pastDeadline: ({ event }) => event.type === 'reconcile' && event.pastDeadline,
    failedExpired: ({ event }) => event.type === 'fail' && event.outcome === 'expired',
    failedConflicted: ({ event }) => event.type === 'fail' && event.outcome === 'conflicted',
    didNothing: ({ event }) => event.type === 'finish' && !event.effects,
  },
});
const ignoredStale = { type: 'ignored', params: { reason: 'stale' } } as const;
const reconcile = [
  { guard: 'noSavedPlan', actions: { type: 'ignored', params: { reason: 'no_plan' } } },
  { guard: 'pastDeadline', target: 'expired', actions: 'applied' },
  { target: 'recovery_waiting', actions: 'applied' },
] as const;
const stoppable = { stop: { target: 'stopped', actions: 'applied' } } as const;

export const dreamJobMachine = model.createMachine({
  id: 'dream.job',
  initial: 'absent',
  on: { '*': { actions: ignoredStale } },
  states: {
    absent: { on: { start: { target: 'running', actions: 'applied' } } },
    running: {
      on: {
        interrupt: { target: 'interrupted', actions: 'applied' },
        expire: { target: 'expired', actions: 'applied' },
        fail: [
          { guard: 'failedExpired', target: 'expired', actions: 'applied' },
          { guard: 'failedConflicted', target: 'conflicted', actions: 'applied' },
          { target: 'partial', actions: 'applied' },
        ],
        finish: [
          { guard: 'didNothing', target: 'no-op', actions: 'applied' },
          { target: 'completed', actions: 'applied' },
        ],
        ...stoppable,
      },
    },
    interrupted: { on: { reconcile, ...stoppable } },
    partial: { on: { reconcile, ...stoppable } },
    recovery_waiting: {
      on: { reconcile, resume: { target: 'running', actions: 'applied' }, ...stoppable },
    },
    expired: {},
    completed: {},
    'no-op': {},
    conflicted: {},
    stopped: {},
  },
});

export const dreamJobMachineDescriptor = Object.freeze({
  machineId: 'dream.job',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/memory/dream-jobs.ts#moveJob',
  lifetime: 'durable-application',
  source: 'server/memory/dream.machine.ts#dreamJobMachine',
  invariants: ['test/memory/dream.test.ts', 'test/memory/dream-all.test.ts'],
  recovery:
    'Durable. Decode the dream_jobs.status column; no actor snapshot is persisted. On start the owner interrupts a pass that was running, then moves a pass with a saved window and proposal to recovery_waiting, or to expired once its original deadline passed, and resumes one per bot. A pass with no saved plan stays interrupted and never asks the model again.',
} as const);

export function decideDreamJob(status: unknown, event: DreamJobEvent): DreamJobDecision {
  if (
    status !== null &&
    status !== undefined &&
    !(dreamJobStatuses as readonly unknown[]).includes(status)
  )
    return { disposition: 'refused', reason: 'unknown_status' };
  const [next, executed] = transition(
    dreamJobMachine,
    dreamJobMachine.resolveState({ value: (status ?? 'absent') as string }) as SnapshotFrom<
      typeof dreamJobMachine
    >,
    event,
  );
  let applied = false,
    ignored: Ignore | null = null;
  for (const action of executed as ReadonlyArray<{ type: string; params?: { reason?: Ignore } }>) {
    if (action.type === 'applied') applied = true;
    else if (action.type === 'ignored' && action.params?.reason) ignored = action.params.reason;
    else throw new Error(`Unsupported dream-job action: ${action.type}.`);
  }
  if (applied === (ignored !== null))
    throw new Error('A dream-job transition returned no single disposition.');
  return applied
    ? { disposition: 'applied', status: next.value as Status }
    : { disposition: 'ignored', reason: ignored as Ignore };
}
