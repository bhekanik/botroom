import { setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export const nativeContinuationStatuses = [
  'observing',
  'pending',
  'submitting',
  'held',
  'delivered',
  'inline',
  'late',
  'needs_review',
  'cancelled',
] as const;
type Status = (typeof nativeContinuationStatuses)[number];

export type NativeContinuationEvent =
  | { type: 'hold' }
  | { type: 'release' }
  | { type: 'admitted' }
  | { type: 'watch' }
  | { type: 'defer'; settled: boolean }
  | { type: 'claim' }
  | { type: 'deliver' }
  | { type: 'windowClosed'; settled: boolean }
  | { type: 'stop'; jobInChat: boolean };

type Ignore = 'duplicate' | 'stale';
export type NativeContinuationEffect = { type: 'needs_review.reported' };
export type NativeContinuationDecision =
  | { disposition: 'applied'; status: Status; effects: NativeContinuationEffect[] }
  | { disposition: 'ignored'; reason: Ignore }
  | { disposition: 'refused'; reason: 'unknown_status' };

const model = setup({
  types: {} as { events: NativeContinuationEvent },
  actions: {
    applied: () => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
    needsReviewReported: () => {},
  },
  guards: {
    jobSettled: ({ event }) =>
      (event.type === 'defer' || event.type === 'windowClosed') && event.settled,
    jobInChat: ({ event }) => event.type === 'stop' && event.jobInChat,
  },
});
const ignoredStale = { type: 'ignored', params: { reason: 'stale' } } as const;
const ignoredDuplicate = { type: 'ignored', params: { reason: 'duplicate' } } as const;
const stop = [
  { guard: 'jobInChat', target: 'late', actions: 'applied' },
  { target: 'cancelled', actions: 'applied' },
] as const;
const windowClosed = [
  { guard: 'jobSettled', target: 'late', actions: 'applied' },
  { target: 'needs_review', actions: ['applied', 'needsReviewReported'] },
] as const;

export const nativeContinuationMachine = model.createMachine({
  id: 'continuation.native-result',
  initial: 'absent',
  on: { watch: { actions: ignoredDuplicate }, '*': { actions: ignoredStale } },
  states: {
    absent: { on: { watch: { target: 'observing', actions: 'applied' } } },
    observing: {
      on: {
        hold: { target: 'held', actions: 'applied' },
        defer: [
          { guard: 'jobSettled', target: 'inline', actions: 'applied' },
          { target: 'pending', actions: 'applied' },
        ],
        stop,
      },
    },
    pending: {
      on: {
        hold: { target: 'held', actions: 'applied' },
        defer: [
          { guard: 'jobSettled', target: 'inline', actions: 'applied' },
          { actions: ignoredStale },
        ],
        claim: { target: 'submitting', actions: 'applied' },
        windowClosed,
        stop,
      },
    },
    submitting: {
      on: {
        hold: { target: 'held', actions: 'applied' },
        claim: { target: 'submitting', actions: 'applied' },
        deliver: { target: 'delivered', actions: 'applied' },
        windowClosed,
        stop,
      },
    },
    needs_review: { on: { stop } },
    held: {
      on: {
        admitted: { target: 'delivered', actions: 'applied' },
        release: { target: 'pending', actions: 'applied' },
        stop,
      },
    },
    cancelled: { on: { stop: { actions: ignoredDuplicate } } },
    delivered: {},
    inline: {},
    late: {},
  },
});

export const nativeContinuationMachineDescriptor = Object.freeze({
  machineId: 'continuation.native-result',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/work/continuations.ts#Continuations',
  lifetime: 'durable-application',
  source: 'server/work/native-continuations.machine.ts#nativeContinuationMachine',
  invariants: [
    'test/work/continuations-lifecycle.test.ts',
    'test/work/continuation-deadline.test.ts',
    'test/trust/approval-runtime.test.ts',
  ],
  recovery:
    'Durable. Decode the native_continuations.status column; no actor snapshot is persisted. A pending or submitting row resumes on the owner tick under its stable submission key, and an unknown status is refused and never delivered. A held row stays inactive until the Work resume transaction checks its journal and releases its exact result reference. Release admits result inspection, never another job execution.',
} as const);

export function decideNativeContinuation(
  status: unknown,
  event: NativeContinuationEvent,
): NativeContinuationDecision {
  if (
    status !== null &&
    status !== undefined &&
    !(nativeContinuationStatuses as readonly unknown[]).includes(status)
  )
    return { disposition: 'refused', reason: 'unknown_status' };
  const [next, executed] = transition(
    nativeContinuationMachine,
    nativeContinuationMachine.resolveState({
      value: (status ?? 'absent') as string,
    }) as SnapshotFrom<typeof nativeContinuationMachine>,
    event,
  );
  let applied = false,
    ignored: Ignore | null = null;
  const effects: NativeContinuationEffect[] = [];
  for (const action of executed as ReadonlyArray<{ type: string; params?: { reason?: Ignore } }>) {
    if (action.type === 'applied') applied = true;
    else if (action.type === 'ignored' && action.params?.reason) ignored = action.params.reason;
    else if (action.type === 'needsReviewReported') effects.push({ type: 'needs_review.reported' });
    else throw new Error(`Unsupported native-continuation action: ${action.type}.`);
  }
  if (applied === (ignored !== null))
    throw new Error('A native-continuation transition returned no single disposition.');
  return applied
    ? { disposition: 'applied', status: next.value as Status, effects }
    : { disposition: 'ignored', reason: ignored as Ignore };
}
