import { initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { z } from 'zod';

export const checkpointStates = ['pending', 'committed', 'failed'] as const;
type CheckpointState = (typeof checkpointStates)[number];
type Context = { sourceId: string; sourceProviderId: string | null };
type Source = { computerId: string; providerId: string | null };

export type CheckpointEvent =
  | { type: 'request' }
  | { type: 'captured'; source: Source }
  | { type: 'captureRefused' }
  | { type: 'captureUnconfirmed' }
  | { type: 'lookedUp'; matches: number }
  | { type: 'lookupUnavailable' };

const refusalReasons = ['source_mismatch', 'unsupported_event', 'unsupported_state'] as const;
type Refusal = (typeof refusalReasons)[number];
const ignoreReasons = ['settled', 'no_match'] as const;
type Ignore = (typeof ignoreReasons)[number];
export type CheckpointDecision =
  | { disposition: 'applied'; state: CheckpointState; problem?: string | null }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore };

const model = setup({
  types: {} as { context: Context; events: CheckpointEvent },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
    problem: (_args, _params: { problem: string | null }) => {},
  },
  guards: {
    sourceChanged: ({ context, event }) =>
      event.type === 'captured' &&
      (event.source.computerId !== context.sourceId ||
        event.source.providerId !== context.sourceProviderId),
    oneMatch: ({ event }) => event.type === 'lookedUp' && event.matches === 1,
    manyMatches: ({ event }) => event.type === 'lookedUp' && event.matches > 1,
  },
});

const settled = { actions: { type: 'ignored', params: { reason: 'settled' } } } as const;
const settledEvents = {
  request: settled,
  captured: settled,
  captureRefused: settled,
  captureUnconfirmed: settled,
  lookedUp: settled,
  lookupUnavailable: settled,
} as const;

export const checkpointMachine = model.createMachine({
  id: 'computer.checkpoint',
  initial: 'absent',
  context: { sourceId: '', sourceProviderId: null },
  on: { '*': { actions: { type: 'refused', params: { reason: 'unsupported_event' } } } },
  states: {
    absent: { on: { request: { target: 'pending', actions: 'applied' } } },
    pending: {
      on: {
        request: { actions: { type: 'refused', params: { reason: 'unsupported_event' } } },
        captured: [
          {
            guard: 'sourceChanged',
            actions: { type: 'refused', params: { reason: 'source_mismatch' } },
          },
          { target: 'committed', actions: 'applied' },
        ],
        captureRefused: {
          target: 'failed',
          actions: ['applied', { type: 'problem', params: { problem: 'snapshot_unconfirmed' } }],
        },
        captureUnconfirmed: {
          actions: ['applied', { type: 'problem', params: { problem: 'snapshot_unconfirmed' } }],
        },
        lookedUp: [
          {
            guard: 'oneMatch',
            target: 'committed',
            actions: ['applied', { type: 'problem', params: { problem: null } }],
          },
          {
            guard: 'manyMatches',
            target: 'failed',
            actions: ['applied', { type: 'problem', params: { problem: 'ambiguous_snapshot' } }],
          },
          { actions: { type: 'ignored', params: { reason: 'no_match' } } },
        ],
        lookupUnavailable: {
          actions: [
            'applied',
            { type: 'problem', params: { problem: 'snapshot_reconciliation_unavailable' } },
          ],
        },
      },
    },
    committed: { on: settledEvents },
    failed: { on: settledEvents },
  },
});

export const checkpointMachineDescriptor = Object.freeze({
  machineId: 'computer.checkpoint',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/computers/manager.ts#ComputerManager',
  lifetime: 'durable-application',
  source: 'server/computers/checkpoint.machine.ts#checkpointMachine',
  invariants: ['test/application/computers.test.ts'],
  recovery:
    'Durable in botroom_computers_state. Decode the checkpoint row state on boot; reconcile settles a pending row by exact name lookup and never issues a second capture. An unknown stored state is refused and left as stored.',
} as const);

const row = z.object({
  state: z.enum(checkpointStates),
  sourceId: z.string(),
  sourceProviderId: z.string().nullable().optional(),
});

export function mapCheckpointActions(
  actions: ReadonlyArray<{ type: string; params?: unknown }>,
): CheckpointDecisionParts {
  let disposition:
    | { disposition: 'applied' }
    | { disposition: 'refused'; reason: Refusal }
    | { disposition: 'ignored'; reason: Ignore }
    | undefined;
  let problem: string | null | undefined;
  for (const action of actions) {
    if (action.type === 'problem')
      problem = z.object({ problem: z.string().nullable() }).strict().parse(action.params).problem;
    else {
      if (disposition)
        throw new Error('A checkpoint transition returned more than one disposition.');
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
      else if (action.type === 'ignored')
        disposition = {
          disposition: 'ignored',
          reason: z
            .object({ reason: z.enum(ignoreReasons) })
            .strict()
            .parse(action.params).reason,
        };
      else throw new Error(`Unsupported checkpoint action: ${action.type}.`);
    }
  }
  if (!disposition || (disposition.disposition !== 'applied' && problem !== undefined))
    throw new Error('A checkpoint transition returned invalid effects or no disposition.');
  return { ...disposition, ...(problem === undefined ? {} : { problem }) };
}
type CheckpointDecisionParts =
  | { disposition: 'applied'; problem?: string | null }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore };

export function decideCheckpoint(stored: unknown, event: CheckpointEvent): CheckpointDecision {
  let current: SnapshotFrom<typeof checkpointMachine>;
  if (stored === null) {
    if (event.type !== 'request') return { disposition: 'refused', reason: 'unsupported_event' };
    const [initial, actions] = initialTransition(checkpointMachine);
    if (actions.length) throw new Error('Checkpoint initialization must not dispatch effects.');
    current = initial;
  } else {
    const parsed = row.safeParse(stored);
    if (!parsed.success) return { disposition: 'refused', reason: 'unsupported_state' };
    current = checkpointMachine.resolveState({
      value: parsed.data.state,
      context: {
        sourceId: parsed.data.sourceId,
        sourceProviderId: parsed.data.sourceProviderId ?? null,
      },
    });
  }
  const [next, actions] = transition(checkpointMachine, current, event);
  const mapped = mapCheckpointActions(actions);
  if (mapped.disposition !== 'applied') return mapped;
  return { ...mapped, state: z.enum(checkpointStates).parse(next.value) };
}
