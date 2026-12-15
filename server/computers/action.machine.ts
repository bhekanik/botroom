import { assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { z } from 'zod';

export const actionStates = ['idle', 'prepared', 'dispatched', 'confirmed', 'uncertain'] as const;
export type ActionState = (typeof actionStates)[number];
type Context = { generation: number };

export type ActionEvent =
  | { type: 'prepare'; generation: number; mutating: boolean }
  | { type: 'respond'; generation: number; onTime: boolean }
  | { type: 'abandon' }
  | { type: 'refuse' }
  | { type: 'fileFailed' }
  | { type: 'lose' }
  | { type: 'restart' }
  | { type: 'providerPaused' };

const refusalReasons = [
  'unresolved',
  'not_prepared',
  'not_dispatched',
  'already_dispatched',
  'unsupported_event',
  'unsupported_state',
] as const;
type Refusal = (typeof refusalReasons)[number];
const ignoreReasons = ['nothing_pending'] as const;
type Ignore = (typeof ignoreReasons)[number];
const outcomes = [
  'prepared',
  'confirmed',
  'abandoned',
  'refused',
  'failed',
  'uncertain',
  'cleared',
] as const;
export type ActionOutcome = (typeof outcomes)[number];
export type ActionDecision =
  | { disposition: 'applied'; state: ActionState; outcome: ActionOutcome; markDirty: boolean }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore };

const model = setup({
  types: {} as { context: Context; events: ActionEvent },
  actions: {
    applied: (_args, _params: { outcome: ActionOutcome }) => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
    markDirty: () => {},
    remember: assign({
      generation: ({ context, event }) =>
        event.type === 'prepare' ? event.generation : context.generation,
    }),
  },
  guards: {
    confirmable: ({ context, event }) =>
      event.type === 'respond' && event.onTime && event.generation === context.generation,
    mutating: ({ event }) => event.type === 'prepare' && event.mutating,
  },
});

const applied = (outcome: ActionOutcome) => ({ type: 'applied', params: { outcome } }) as const;
const refuse = (reason: Refusal) => ({ actions: { type: 'refused', params: { reason } } }) as const;
const preparing = [
  {
    guard: 'mutating',
    target: 'prepared',
    actions: ['remember', 'markDirty', applied('prepared')],
  },
  { target: 'prepared', actions: ['remember', applied('prepared')] },
] as const;
const unresolved = { prepare: refuse('unresolved') } as const;
const settled = {
  prepare: preparing,
  respond: refuse('not_dispatched'),
  abandon: refuse('not_prepared'),
  refuse: refuse('not_prepared'),
  fileFailed: refuse('not_prepared'),
  lose: refuse('not_prepared'),
  restart: { actions: { type: 'ignored', params: { reason: 'nothing_pending' } } },
  providerPaused: { target: 'idle', actions: applied('cleared') },
} as const;
const inFlight = {
  ...unresolved,
  refuse: { target: 'idle', actions: applied('refused') },
  fileFailed: { target: 'idle', actions: applied('failed') },
  lose: { target: 'uncertain', actions: applied('uncertain') },
  restart: { target: 'uncertain', actions: applied('uncertain') },
  providerPaused: { target: 'idle', actions: applied('cleared') },
} as const;

export const actionMachine = model.createMachine({
  id: 'computer.action',
  initial: 'idle',
  context: { generation: 0 },
  states: {
    idle: { on: settled },
    confirmed: { on: settled },
    prepared: {
      on: {
        ...inFlight,
        respond: refuse('not_dispatched'),
        abandon: { target: 'idle', actions: applied('abandoned') },
      },
    },
    dispatched: {
      on: {
        ...inFlight,
        abandon: refuse('already_dispatched'),
        respond: [
          { guard: 'confirmable', target: 'confirmed', actions: applied('confirmed') },
          { target: 'uncertain', actions: applied('uncertain') },
        ],
      },
    },
    uncertain: {
      on: {
        ...unresolved,
        respond: refuse('not_dispatched'),
        abandon: refuse('not_prepared'),
        refuse: refuse('not_prepared'),
        fileFailed: refuse('not_prepared'),
        lose: { actions: applied('uncertain') },
        restart: { actions: applied('uncertain') },
        providerPaused: { target: 'idle', actions: applied('cleared') },
      },
    },
  },
});

export const actionMachineDescriptor = Object.freeze({
  machineId: 'computer.action',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/computers/manager.ts#ComputerManager',
  lifetime: 'durable-application',
  source: 'server/computers/action.machine.ts#actionMachine',
  invariants: ['test/application/computers.test.ts'],
  recovery:
    'Durable as computer.actionPending and computer.dirty in botroom_computers_state. A mark found after a restart means the outcome is unknown: reconcile fences the lease and pauses the computer, and only a provider-confirmed pause clears the mark. An unresolved mark refuses any new action on that computer.',
} as const);

export type ActionFacts = {
  pending: boolean;
  leased: boolean;
  dispatched: boolean;
  generation: number;
};
const facts = z.object({
  pending: z.boolean(),
  leased: z.boolean(),
  dispatched: z.boolean(),
  generation: z.number().int().nonnegative(),
});

function mapActionActions(
  actions: ReadonlyArray<{ type: string; params?: unknown }>,
):
  | { disposition: 'applied'; outcome: ActionOutcome; markDirty: boolean }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore } {
  let disposition:
    | { disposition: 'applied'; outcome: ActionOutcome }
    | { disposition: 'refused'; reason: Refusal }
    | { disposition: 'ignored'; reason: Ignore }
    | undefined;
  let markDirty = false;
  for (const action of actions) {
    if (action.type === 'markDirty' && action.params === undefined) markDirty = true;
    else {
      if (disposition) throw new Error('An action transition returned more than one disposition.');
      if (action.type === 'applied')
        disposition = {
          disposition: 'applied',
          outcome: z
            .object({ outcome: z.enum(outcomes) })
            .strict()
            .parse(action.params).outcome,
        };
      else if (action.type === 'refused')
        disposition = {
          disposition: 'refused',
          reason: z
            .object({ reason: z.enum(refusalReasons) })
            .strict()
            .parse(action.params).reason,
        };
      else if (action.type === 'ignored')
        disposition = {
          disposition: 'ignored',
          reason: z
            .object({ reason: z.enum(ignoreReasons) })
            .strict()
            .parse(action.params).reason,
        };
      else throw new Error(`Unsupported action transition: ${action.type}.`);
    }
  }
  if (!disposition || (disposition.disposition !== 'applied' && markDirty))
    throw new Error('An action transition returned invalid effects or no disposition.');
  return disposition.disposition === 'applied' ? { ...disposition, markDirty } : disposition;
}

export function actionStateOf(stored: ActionFacts): ActionState | null {
  const parsed = facts.safeParse(stored);
  if (!parsed.success) return null;
  if (!parsed.data.pending) return 'idle';
  return parsed.data.dispatched ? 'dispatched' : parsed.data.leased ? 'prepared' : 'uncertain';
}

export function decideAction(stored: ActionFacts, event: ActionEvent): ActionDecision {
  const state = actionStateOf(stored);
  if (state === null) return { disposition: 'refused', reason: 'unsupported_state' };
  let current: SnapshotFrom<typeof actionMachine>;
  if (state === 'idle') {
    const [initial, actions] = initialTransition(actionMachine);
    if (actions.length) throw new Error('Action initialization must not dispatch effects.');
    current = initial;
  } else
    current = actionMachine.resolveState({
      value: state,
      context: { generation: stored.generation },
    });
  const [next, actions] = transition(actionMachine, current, event);
  const mapped = mapActionActions(actions);
  if (mapped.disposition !== 'applied') return mapped;
  return { ...mapped, state: z.enum(actionStates).parse(next.value) };
}
