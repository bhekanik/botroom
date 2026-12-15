import { setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export const actionContinuationStatuses = [
  'pending',
  'submitting',
  'held',
  'delivered',
  'inline',
  'expired',
  'cancelled',
] as const;
type Status = (typeof actionContinuationStatuses)[number];

export type ActionContinuationEvent =
  | { type: 'hold' }
  | { type: 'release' }
  | { type: 'admitted' }
  | { type: 'watch' }
  | { type: 'inline' }
  | { type: 'cancel' }
  | { type: 'cancelSubmitting' }
  | { type: 'claim' }
  | { type: 'deliver' }
  | { type: 'deadline'; blocked: boolean; task: boolean; input: boolean }
  | { type: 'revive' }
  | { type: 'stop' };

type Ignore = 'duplicate' | 'stale' | 'outlives_window';
export type ActionContinuationDecision =
  | { disposition: 'applied'; status: Status }
  | { disposition: 'ignored'; reason: Ignore }
  | { disposition: 'refused'; reason: 'unknown_status' };

const model = setup({
  types: {} as { events: ActionContinuationEvent },
  actions: {
    applied: () => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
  },
  guards: {
    windowBound: ({ event }) =>
      event.type === 'deadline' && (event.blocked || (!event.task && !event.input)),
  },
});
const ignoredStale = { type: 'ignored', params: { reason: 'stale' } } as const;
const ignoredDuplicate = { type: 'ignored', params: { reason: 'duplicate' } } as const;
const open = {
  hold: { target: 'held', actions: 'applied' },
  cancel: { target: 'cancelled', actions: 'applied' },
  claim: { target: 'submitting', actions: 'applied' },
  deadline: [
    { guard: 'windowBound', target: 'expired', actions: 'applied' },
    { actions: { type: 'ignored', params: { reason: 'outlives_window' } } },
  ],
  stop: { target: 'cancelled', actions: 'applied' },
} as const;

export const actionContinuationMachine = model.createMachine({
  id: 'continuation.action',
  initial: 'absent',
  on: { watch: { actions: ignoredDuplicate }, '*': { actions: ignoredStale } },
  states: {
    absent: { on: { watch: { target: 'pending', actions: 'applied' } } },
    pending: { on: { ...open, inline: { target: 'inline', actions: 'applied' } } },
    submitting: {
      on: {
        ...open,
        cancelSubmitting: { target: 'cancelled', actions: 'applied' },
        deliver: { target: 'delivered', actions: 'applied' },
      },
    },
    expired: {
      on: {
        revive: { target: 'pending', actions: 'applied' },
        stop: { target: 'cancelled', actions: 'applied' },
      },
    },
    held: {
      on: {
        admitted: { target: 'delivered', actions: 'applied' },
        release: { target: 'pending', actions: 'applied' },
        stop: { target: 'cancelled', actions: 'applied' },
      },
    },
    cancelled: { on: { stop: { actions: ignoredDuplicate } } },
    delivered: {},
    inline: {},
  },
});

export const actionContinuationMachineDescriptor = Object.freeze({
  machineId: 'continuation.action',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/work/continuations.ts#Continuations',
  lifetime: 'durable-application',
  source: 'server/work/action-continuations.machine.ts#actionContinuationMachine',
  invariants: [
    'test/work/continuations-lifecycle.test.ts',
    'test/work/continuation-deadline.test.ts',
    'test/work/blocked-requests.test.ts',
    'test/policy/governance.test.ts',
  ],
  recovery:
    'Durable. Decode the action_continuations.status column; no actor snapshot is persisted. A pending or submitting row resumes on the owner tick under its stable submission key. An expired row whose input is still unanswered is revived by the owner on restart. A held row stays inactive until the Work resume transaction checks its journal and releases its exact result reference into the current generation.',
} as const);

export function decideActionContinuation(
  status: unknown,
  event: ActionContinuationEvent,
): ActionContinuationDecision {
  if (
    status !== null &&
    status !== undefined &&
    !(actionContinuationStatuses as readonly unknown[]).includes(status)
  )
    return { disposition: 'refused', reason: 'unknown_status' };
  const [next, executed] = transition(
    actionContinuationMachine,
    actionContinuationMachine.resolveState({
      value: (status ?? 'absent') as string,
    }) as SnapshotFrom<typeof actionContinuationMachine>,
    event,
  );
  let applied = false,
    ignored: Ignore | null = null;
  for (const action of executed as ReadonlyArray<{ type: string; params?: { reason?: Ignore } }>) {
    if (action.type === 'applied') applied = true;
    else if (action.type === 'ignored' && action.params?.reason) ignored = action.params.reason;
    else throw new Error(`Unsupported action-continuation action: ${action.type}.`);
  }
  if (applied === (ignored !== null))
    throw new Error('An action-continuation transition returned no single disposition.');
  return applied
    ? { disposition: 'applied', status: next.value as Status }
    : { disposition: 'ignored', reason: ignored as Ignore };
}
