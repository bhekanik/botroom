import { assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { z } from 'zod';

export const physicalStates = [
  'creating',
  'resuming',
  'running',
  'checkpointing',
  'pausing',
  'paused',
  'error',
] as const;
export type PhysicalState = (typeof physicalStates)[number];
export const activeStates: readonly PhysicalState[] = [
  'creating',
  'running',
  'resuming',
  'checkpointing',
  'pausing',
  'error',
];

type Context = { observed: string | null };

export type PhysicalEvent =
  | { type: 'create' }
  | { type: 'resume' }
  | { type: 'ready' }
  | { type: 'startRefused' }
  | { type: 'startUnconfirmed' }
  | { type: 'checkpointStart' }
  | { type: 'checkpointDone'; from: 'running' | 'error' }
  | { type: 'checkpointUnconfirmed' }
  | { type: 'pause' }
  | { type: 'pauseImpossible' }
  | { type: 'pauseConfirmed' }
  | { type: 'pauseUnconfirmed' }
  | { type: 'observedPaused' }
  | { type: 'observedRunning' }
  | { type: 'observedOther'; observed: string }
  | { type: 'statusUnknown' }
  | { type: 'identityMismatch' }
  | { type: 'restore'; permitted: boolean }
  | { type: 'adopt'; observed: string };

const refusalReasons = [
  'not_paused',
  'not_starting',
  'not_resuming',
  'not_checkpointable',
  'not_checkpointing',
  'not_pausing',
  'not_restorable',
  'unsupported_event',
  'unsupported_state',
] as const;
type Refusal = (typeof refusalReasons)[number];
export type PhysicalDecision =
  | { disposition: 'applied'; state: PhysicalState; observed: string | null }
  | { disposition: 'refused'; reason: Refusal };

const model = setup({
  types: {} as { context: Context; events: PhysicalEvent },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    observeRunning: assign({ observed: 'running' }),
    observePaused: assign({ observed: 'paused' }),
    observeReported: assign({
      observed: ({ context, event }) =>
        event.type === 'observedOther' ? event.observed : context.observed,
    }),
  },
  guards: {
    restorePermitted: ({ event }) => event.type === 'restore' && event.permitted === true,
    adoptRunning: ({ event }) => event.type === 'adopt' && event.observed === 'running',
    adoptPaused: ({ event }) => event.type === 'adopt' && event.observed === 'paused',
    checkpointFromError: ({ event }) => event.type === 'checkpointDone' && event.from === 'error',
  },
});

const refuse = (reason: Refusal) => ({ actions: { type: 'refused', params: { reason } } }) as const;
const toError = { target: 'error', actions: 'applied' } as const;
const toPaused = { target: 'paused', actions: ['observePaused', 'applied'] } as const;
const observations = {
  observedPaused: toPaused,
  observedRunning: { actions: ['observeRunning', 'applied'] },
  observedOther: { target: 'error', actions: ['observeReported', 'applied'] },
  statusUnknown: toError,
  identityMismatch: toError,
  pause: { target: 'pausing', actions: 'applied' },
  create: refuse('unsupported_event'),
  adopt: refuse('unsupported_event'),
} as const;
const notRunnable = {
  ready: refuse('not_starting'),
  startRefused: refuse('not_resuming'),
  startUnconfirmed: refuse('not_starting'),
  checkpointStart: refuse('not_checkpointable'),
  checkpointDone: refuse('not_checkpointing'),
  checkpointUnconfirmed: refuse('not_checkpointing'),
  pauseImpossible: refuse('not_pausing'),
  pauseConfirmed: refuse('not_pausing'),
  pauseUnconfirmed: refuse('not_pausing'),
  restore: refuse('not_restorable'),
  resume: refuse('not_paused'),
} as const;
const starting = (refusedStart: object) =>
  ({
    on: {
      ...observations,
      ...notRunnable,
      ready: { target: 'running', actions: ['observeRunning', 'applied'] },
      startUnconfirmed: toError,
      ...refusedStart,
    },
  }) as const;

export const physicalMachine = model.createMachine({
  id: 'computer.physical',
  initial: 'absent',
  context: { observed: null },
  states: {
    absent: {
      on: {
        create: { target: 'creating', actions: 'applied' },
        adopt: [
          { guard: 'adoptRunning', target: 'running', actions: 'applied' },
          { guard: 'adoptPaused', target: 'paused', actions: 'applied' },
          { target: 'error', actions: 'applied' },
        ],
        resume: refuse('not_paused'),
        ready: refuse('not_starting'),
        startRefused: refuse('not_resuming'),
        startUnconfirmed: refuse('not_starting'),
        checkpointStart: refuse('not_checkpointable'),
        checkpointDone: refuse('not_checkpointing'),
        checkpointUnconfirmed: refuse('not_checkpointing'),
        pause: refuse('unsupported_state'),
        pauseImpossible: refuse('not_pausing'),
        pauseConfirmed: refuse('not_pausing'),
        pauseUnconfirmed: refuse('not_pausing'),
        observedPaused: refuse('unsupported_state'),
        observedRunning: refuse('unsupported_state'),
        observedOther: refuse('unsupported_state'),
        statusUnknown: refuse('unsupported_state'),
        identityMismatch: refuse('unsupported_state'),
        restore: refuse('not_restorable'),
      },
    },
    creating: starting({}),
    resuming: starting({ startRefused: { target: 'paused', actions: 'applied' } }),
    running: {
      on: {
        ...observations,
        ...notRunnable,
        checkpointStart: { target: 'checkpointing', actions: 'applied' },
        startUnconfirmed: toError,
        restore: [
          { guard: 'restorePermitted', target: 'running', actions: 'applied' },
          refuse('not_restorable'),
        ],
      },
    },
    error: {
      on: {
        ...observations,
        ...notRunnable,
        checkpointStart: { target: 'checkpointing', actions: 'applied' },
        startUnconfirmed: toError,
        restore: [
          { guard: 'restorePermitted', target: 'running', actions: 'applied' },
          refuse('not_restorable'),
        ],
      },
    },
    checkpointing: {
      on: {
        ...observations,
        ...notRunnable,
        checkpointDone: [
          { guard: 'checkpointFromError', target: 'error', actions: 'applied' },
          { target: 'running', actions: 'applied' },
        ],
        checkpointUnconfirmed: toError,
        startUnconfirmed: toError,
      },
    },
    pausing: {
      on: {
        ...observations,
        ...notRunnable,
        pauseImpossible: toError,
        pauseConfirmed: toPaused,
        pauseUnconfirmed: toError,
      },
    },
    paused: {
      on: {
        ...observations,
        ...notRunnable,
        resume: { target: 'resuming', actions: 'applied' },
      },
    },
  },
});

export const physicalMachineDescriptor = Object.freeze({
  machineId: 'computer.physical',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/computers/manager.ts#ComputerManager',
  lifetime: 'durable-application',
  source: 'server/computers/physical.machine.ts#physicalMachine',
  invariants: ['test/application/computers.test.ts'],
  recovery:
    'Durable in botroom_computers_state: computer.state and computer.providerState. A restart decodes them as stored (an unknown stored state reads as error) and reconcile inspects every computer with a provider ID; paused is only ever set from a provider-confirmed pause or observation.',
} as const);

const stored = z.object({ state: z.string(), providerState: z.string().nullable().optional() });

function mapPhysicalActions(
  actions: ReadonlyArray<{ type: string; params?: unknown }>,
): { disposition: 'applied' } | { disposition: 'refused'; reason: Refusal } {
  let disposition:
    | { disposition: 'applied' }
    | { disposition: 'refused'; reason: Refusal }
    | undefined;
  for (const action of actions) {
    if (disposition)
      throw new Error('A physical-computer transition returned more than one disposition.');
    if (action.type === 'applied' && action.params === undefined)
      disposition = { disposition: 'applied' };
    else if (action.type === 'refused')
      disposition = {
        disposition: 'refused',
        reason: z
          .object({ reason: z.enum(refusalReasons) })
          .strict()
          .parse(action.params).reason,
      };
    else throw new Error(`Unsupported physical-computer action: ${action.type}.`);
  }
  if (!disposition) throw new Error('A physical-computer transition returned no disposition.');
  return disposition;
}

export function decidePhysical(
  row: { state: unknown; providerState?: unknown } | null,
  event: PhysicalEvent,
): PhysicalDecision {
  let current: SnapshotFrom<typeof physicalMachine>;
  if (row === null) {
    const [initial, actions] = initialTransition(physicalMachine);
    if (actions.length)
      throw new Error('Physical-computer initialization must not dispatch effects.');
    current = initial;
  } else {
    const parsed = stored.safeParse({ state: row.state, providerState: row.providerState ?? null });
    if (!parsed.success) return { disposition: 'refused', reason: 'unsupported_state' };
    const state = (physicalStates as readonly string[]).includes(parsed.data.state)
      ? parsed.data.state
      : 'error';
    current = physicalMachine.resolveState({
      value: state,
      context: { observed: parsed.data.providerState ?? null },
    });
  }
  const [next, actions] = transition(physicalMachine, current, event);
  const mapped = mapPhysicalActions(actions);
  if (mapped.disposition !== 'applied') return mapped;
  return {
    ...mapped,
    state: z.enum(physicalStates).parse(next.value),
    observed: next.context.observed,
  };
}
