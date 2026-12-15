import { assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { z } from 'zod';

export const jobStatuses = [
  'waiting_resource',
  'acquiring',
  'leased',
  'waiting_controller',
  'needs_review',
  'completed',
  'failed',
  'cancelled',
] as const;
export type JobStatus = (typeof jobStatuses)[number];
export type FenceOutcome = 'completed' | 'failed' | 'cancelled' | 'needs_review';
export const recoverablePauses = [
  'provider_paused',
  'deadline_or_budget',
  'idle_or_recovery_or_budget',
] as const;

type Context = { generation: number; reason: string | null; held: boolean };

export type LeaseEvent =
  | { type: 'open' }
  | { type: 'wait'; reason: string; hostUnavailable?: boolean }
  | { type: 'begin' }
  | { type: 'grant' }
  | { type: 'fence'; outcome: FenceOutcome; reason: string }
  | { type: 'cancelRoot' }
  | { type: 'expire'; reason: string }
  | { type: 'recover'; permitted: boolean }
  | { type: 'takeover' }
  | { type: 'handback' };

const refusalReasons = [
  'no_job',
  'job_closed',
  'not_waiting',
  'not_acquiring',
  'lease_held',
  'not_recoverable',
  'not_leased',
  'not_taken_over',
  'unsupported_event',
  'unsupported_state',
] as const;
type Refusal = (typeof refusalReasons)[number];
const ignoreReasons = ['job_closed', 'job_cancelled', 'no_job'] as const;
type Ignore = (typeof ignoreReasons)[number];
export type LeaseEffect = { type: 'job.hostUnavailable' };
export type LeaseDecision =
  | {
      disposition: 'applied';
      job: JobStatus | null;
      lease: 'free' | 'held';
      generation: number;
      reason?: string | null;
      effects: LeaseEffect[];
    }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore; generation: number; lease: 'free' | 'held' };

const model = setup({
  types: {} as { context: Context; events: LeaseEvent },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
    hostUnavailable: () => {},
    setReason: assign({
      reason: ({ event }) =>
        event.type === 'wait' || event.type === 'fence' || event.type === 'expire'
          ? event.reason
          : null,
    }),
    clearReason: assign({ reason: null }),
    grantLease: assign({ generation: ({ context }) => context.generation + 1, held: true }),
    endLease: assign({ generation: ({ context }) => context.generation + 1, held: false }),
  },
  guards: {
    hostProvedNothingStarted: ({ event }) =>
      event.type === 'wait' && event.hostUnavailable === true,
    recoveryPermitted: ({ context, event }) =>
      event.type === 'recover' &&
      event.permitted &&
      (recoverablePauses as readonly (string | null)[]).includes(context.reason),
    leaseHeld: ({ context }) => context.held,
    fenceCancelled: ({ event }) => event.type === 'fence' && event.outcome === 'cancelled',
    fenceCompleted: ({ event }) => event.type === 'fence' && event.outcome === 'completed',
    fenceFailed: ({ event }) => event.type === 'fence' && event.outcome === 'failed',
  },
});

const refuse = (reason: Refusal) => ({ actions: { type: 'refused', params: { reason } } }) as const;
const ignore = (reason: Ignore) => ({ actions: { type: 'ignored', params: { reason } } }) as const;
const waits = [
  {
    guard: 'hostProvedNothingStarted',
    target: 'waiting_resource',
    actions: ['setReason', 'applied', 'hostUnavailable'],
  },
  { target: 'waiting_resource', actions: ['setReason', 'applied'] },
] as const;
const toCancelled = { target: 'cancelled', actions: 'applied' } as const;
const expires = { target: 'cancelled', actions: ['setReason', 'applied'] } as const;
const fencesOpenJob = [
  { guard: 'fenceCompleted', target: 'completed', actions: ['setReason', 'endLease', 'applied'] },
  { guard: 'fenceFailed', target: 'failed', actions: ['setReason', 'endLease', 'applied'] },
  { guard: 'fenceCancelled', target: 'cancelled', actions: ['setReason', 'endLease', 'applied'] },
  { target: 'needs_review', actions: ['setReason', 'endLease', 'applied'] },
] as const;
const closedFence = (reason: Ignore) =>
  ({ actions: ['endLease', { type: 'ignored', params: { reason } }] }) as const;
const granted = [
  { guard: 'leaseHeld', actions: { type: 'refused', params: { reason: 'lease_held' } } },
  { target: 'leased', actions: ['clearReason', 'grantLease', 'applied'] },
] as const;
const closed = (reason: Ignore) =>
  ({
    on: {
      open: refuse('unsupported_event'),
      wait: refuse('job_closed'),
      begin: refuse('job_closed'),
      grant: refuse('job_closed'),
      fence: closedFence(reason),
      cancelRoot: ignore(reason),
      expire: ignore(reason),
      recover: refuse('job_closed'),
      takeover: refuse('job_closed'),
      handback: refuse('job_closed'),
    },
  }) as const;
const active = (extra: object = {}) =>
  ({
    on: {
      open: refuse('unsupported_event'),
      wait: waits,
      begin: { target: 'acquiring', actions: 'applied' },
      grant: refuse('not_acquiring'),
      fence: fencesOpenJob,
      cancelRoot: toCancelled,
      expire: expires,
      recover: refuse('not_recoverable'),
      takeover: refuse('not_leased'),
      handback: refuse('not_taken_over'),
      ...extra,
    },
  }) as const;

export const leaseMachine = model.createMachine({
  id: 'computer.lease',
  initial: 'absent',
  context: { generation: 0, reason: null, held: false },
  states: {
    absent: {
      on: {
        open: { target: 'waiting_resource', actions: ['clearReason', 'applied'] },
        fence: closedFence('no_job'),
        wait: refuse('no_job'),
        begin: refuse('no_job'),
        grant: refuse('no_job'),
        cancelRoot: refuse('no_job'),
        expire: refuse('no_job'),
        recover: refuse('no_job'),
        takeover: refuse('no_job'),
        handback: refuse('no_job'),
      },
    },
    waiting_resource: active(),
    acquiring: active({ begin: { target: 'acquiring', actions: 'applied' }, grant: granted }),
    leased: active({
      takeover: [
        { guard: 'leaseHeld', target: 'waiting_controller', actions: 'applied' },
        refuse('not_leased'),
      ],
    }),
    waiting_controller: active({
      begin: refuse('not_waiting'),
      handback: { target: 'leased', actions: 'applied' },
    }),
    needs_review: active({
      begin: refuse('not_waiting'),
      wait: refuse('not_waiting'),
      recover: [
        {
          guard: 'recoveryPermitted',
          target: 'waiting_resource',
          actions: ['clearReason', 'applied'],
        },
        refuse('not_recoverable'),
      ],
    }),
    completed: closed('job_closed'),
    failed: closed('job_closed'),
    cancelled: {
      on: {
        open: refuse('unsupported_event'),
        wait: refuse('job_closed'),
        begin: refuse('job_closed'),
        grant: refuse('job_closed'),
        fence: [
          { guard: 'fenceCancelled', actions: ['setReason', 'endLease', 'applied'] },
          closedFence('job_cancelled'),
        ],
        cancelRoot: ignore('job_cancelled'),
        expire: ignore('job_cancelled'),
        recover: refuse('job_closed'),
        takeover: refuse('job_closed'),
        handback: refuse('job_closed'),
      },
    },
  },
});

export const leaseMachineDescriptor = Object.freeze({
  machineId: 'computer.lease',
  engine: 'xstate-v5',
  modelVersion: 2,
  owner: 'server/computers/manager.ts#ComputerManager',
  lifetime: 'durable-application',
  source: 'server/computers/lease.machine.ts#leaseMachine',
  invariants: ['test/application/computers.test.ts'],
  recovery:
    'Durable in botroom_computers_state: job.status, computer.lease, computer.generation and computer.control. A restart decodes them as stored; a lease that was fenced never matches again, a job left acquiring is started again by its next acquire, a job waiting_controller keeps its person in control until they hand back, the lease ends or the reconcile tick finds five minutes with no input from them, and no timer resumes.',
} as const);

type LeaseFacts = { job: string | null; reason?: string | null; held: boolean; generation: number };
const facts = z.object({
  job: z.enum(jobStatuses).nullable(),
  reason: z.string().nullable().optional(),
  held: z.boolean(),
  generation: z.number().int().nonnegative(),
});

export function leaseCurrent(
  computer:
    | {
        providerId?: unknown;
        lease?: { leaseId?: unknown; generation?: unknown; jobId?: unknown } | null;
      }
    | undefined,
  presented:
    | { leaseId?: unknown; generation?: unknown; jobId?: unknown; providerId?: unknown }
    | undefined,
): boolean {
  const held = computer?.lease;
  return (
    !!held &&
    !!presented &&
    held.leaseId === presented.leaseId &&
    held.generation === presented.generation &&
    held.jobId === presented.jobId &&
    computer.providerId === presented.providerId
  );
}

function mapLeaseActions(
  actions: ReadonlyArray<{ type: string; params?: unknown }>,
):
  | { disposition: 'applied'; effects: LeaseEffect[] }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore } {
  let disposition:
    | { disposition: 'applied' }
    | { disposition: 'refused'; reason: Refusal }
    | { disposition: 'ignored'; reason: Ignore }
    | undefined;
  const effects: LeaseEffect[] = [];
  for (const action of actions) {
    if (action.type === 'hostUnavailable') effects.push({ type: 'job.hostUnavailable' });
    else {
      if (disposition) throw new Error('A lease transition returned more than one disposition.');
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
      else throw new Error(`Unsupported lease action: ${action.type}.`);
    }
  }
  if (!disposition) throw new Error('A lease transition returned no disposition.');
  if (disposition.disposition !== 'applied') return disposition;
  return { ...disposition, effects };
}

export function decideLease(stored: LeaseFacts, event: LeaseEvent): LeaseDecision {
  const parsed = facts.safeParse(stored);
  if (!parsed.success) return { disposition: 'refused', reason: 'unsupported_state' };
  const { job, held, generation, reason = null } = parsed.data;
  const context = { generation, reason, held };
  let current: SnapshotFrom<typeof leaseMachine>;
  if (job === null) {
    const [initial, actions] = initialTransition(leaseMachine);
    if (actions.length) throw new Error('Lease initialization must not dispatch effects.');
    current = leaseMachine.resolveState({ value: initial.value, context });
  } else current = leaseMachine.resolveState({ value: job, context });
  const [next, actions] = transition(leaseMachine, current, event);
  const mapped = mapLeaseActions(actions);
  if (mapped.disposition === 'refused') return mapped;
  const lease = next.context.held ? 'held' : 'free';
  if (mapped.disposition === 'ignored')
    return { ...mapped, generation: next.context.generation, lease };
  const value = z.enum(['absent', ...jobStatuses]).parse(next.value);
  return {
    ...mapped,
    job: value === 'absent' ? null : value,
    lease,
    generation: next.context.generation,
    ...(['wait', 'fence', 'expire', 'grant', 'recover'].includes(event.type)
      ? { reason: next.context.reason }
      : {}),
  };
}
