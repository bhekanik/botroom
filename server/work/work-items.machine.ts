import { assign, initialTransition, setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { z } from 'zod';

export const workItemStatuses = [
  'open',
  'waiting',
  'blocked',
  'pausing',
  'paused',
  'done',
  'cancelled',
] as const;
export const workItemActiveStatuses = ['open', 'waiting', 'blocked'] as const;
export const workItemOutcomes = ['continue', 'wait', 'ask', 'done', 'blocked'] as const;
export const NUDGES_BEFORE_STALL = 2;
type WorkStatus = (typeof workItemStatuses)[number];
type ActiveStatus = (typeof workItemActiveStatuses)[number];
type WorkOutcome = (typeof workItemOutcomes)[number];
type Context = { revision: number; nextActionAt: number | null };
type WorkReasonFacts = { hasNextAction: boolean; hasWaitingOn: boolean };
export type WorkOutcomeFacts = WorkReasonFacts & { hasWakeAt: boolean; hasEvidence: boolean };
type WorkOutcomeRefusal =
  | 'outcome_wait'
  | 'outcome_continue'
  | 'outcome_done'
  | 'outcome_blocked'
  | 'outcome_ask';

export function workOutcomeRefusal(
  outcome: WorkOutcome,
  facts: WorkOutcomeFacts,
): WorkOutcomeRefusal | null {
  if (outcome === 'wait' && facts?.hasWaitingOn !== true && facts?.hasWakeAt !== true)
    return 'outcome_wait';
  if (outcome === 'continue' && facts?.hasNextAction !== true) return 'outcome_continue';
  if (outcome === 'done' && facts?.hasEvidence !== true) return 'outcome_done';
  if (outcome === 'blocked' && facts?.hasWaitingOn !== true && facts?.hasNextAction !== true)
    return 'outcome_blocked';
  if (outcome === 'ask' && facts?.hasWaitingOn !== true) return 'outcome_ask';
  return null;
}

export type WorkItemEvent =
  | { type: 'open'; nextActionAt: number | null }
  | { type: 'pause'; expectedRevision: number }
  | { type: 'stop' }
  | { type: 'quiescent'; expectedRevision: number }
  | { type: 'resume'; expectedRevision: number; status: ActiveStatus; nextActionAt?: number | null }
  | { type: 'checkUpdate'; expectedRevision: number }
  | ({
      type: 'update';
      expectedRevision: number;
      status: ActiveStatus;
      nextActionAt: number | null;
      changed: boolean;
    } & WorkReasonFacts)
  | { type: 'close'; expectedRevision: number; status: 'done' | 'cancelled'; hasEvidence: boolean }
  | { type: 'reopen'; expectedRevision: number; status: ActiveStatus; nextActionAt: number | null }
  | { type: 'outcome'; outcome: WorkOutcome; nextActionAt: number | null; facts: WorkOutcomeFacts }
  | { type: 'stall'; noProgress: boolean }
  | { type: 'nudge'; room: boolean; unchangedNudges: number; now: number }
  | { type: 'clearDue'; dueAt: number; now: number }
  | { type: 'deferWake'; dueAt: number; now: number; nextAt: number };

const refusalReasons = [
  'closed',
  'paused',
  'revision',
  'unsupported_event',
  'waiting_data',
  'blocked_data',
  'close_evidence',
  'outcome_wait',
  'outcome_continue',
  'outcome_done',
  'outcome_blocked',
  'outcome_ask',
] as const;
type Refusal = (typeof refusalReasons)[number];
type Ignore = 'stale_deadline' | 'no_stall' | 'not_in_progress';
export type WorkItemEffect =
  | { type: 'item.closed' }
  | { type: 'item.stalled' }
  | { type: 'item.nudge' };
export type WorkItemDecision =
  | {
      disposition: 'applied';
      status: WorkStatus;
      revision: number;
      nextActionAt: number | null;
      effects: WorkItemEffect[];
    }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore };

const model = setup({
  types: {} as { context: Context; events: WorkItemEvent },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    ignored: (_args, _params: { reason: Ignore }) => {},
    itemClosed: () => {},
    itemStalled: () => {},
    itemNudged: () => {},
  },
  guards: {
    staleRevision: ({ context, event }) =>
      'expectedRevision' in event && event.expectedRevision !== context.revision,
    resumeOpen: ({ event }) => event.type === 'resume' && event.status === 'open',
    resumeWaiting: ({ event }) => event.type === 'resume' && event.status === 'waiting',
    resumeBlocked: ({ event }) => event.type === 'resume' && event.status === 'blocked',
    reopenOpen: ({ event }) => event.type === 'reopen' && event.status === 'open',
    reopenWaiting: ({ event }) => event.type === 'reopen' && event.status === 'waiting',
    reopenBlocked: ({ event }) => event.type === 'reopen' && event.status === 'blocked',
    missingWaitingData: ({ event }) =>
      event.type === 'update' &&
      event.status === 'waiting' &&
      event.hasWaitingOn !== true &&
      event.nextActionAt === null &&
      event.hasNextAction !== true,
    missingBlockedData: ({ event }) =>
      event.type === 'update' &&
      event.status === 'blocked' &&
      event.hasWaitingOn !== true &&
      event.hasNextAction !== true,
    missingCloseEvidence: ({ event }) => event.type === 'close' && event.hasEvidence !== true,
    missingWaitFacts: ({ event }) =>
      event.type === 'outcome' && workOutcomeRefusal(event.outcome, event.facts) === 'outcome_wait',
    missingContinueFacts: ({ event }) =>
      event.type === 'outcome' &&
      workOutcomeRefusal(event.outcome, event.facts) === 'outcome_continue',
    missingDoneFacts: ({ event }) =>
      event.type === 'outcome' && workOutcomeRefusal(event.outcome, event.facts) === 'outcome_done',
    missingBlockedFacts: ({ event }) =>
      event.type === 'outcome' &&
      workOutcomeRefusal(event.outcome, event.facts) === 'outcome_blocked',
    missingAskFacts: ({ event }) =>
      event.type === 'outcome' && workOutcomeRefusal(event.outcome, event.facts) === 'outcome_ask',
    updateOpen: ({ event }) => event.type === 'update' && event.status === 'open',
    updateWaiting: ({ event }) => event.type === 'update' && event.status === 'waiting',
    updateBlocked: ({ event }) => event.type === 'update' && event.status === 'blocked',
    closeDone: ({ event }) => event.type === 'close' && event.status === 'done',
    outcomeDone: ({ event }) => event.type === 'outcome' && event.outcome === 'done',
    outcomeWaiting: ({ event }) =>
      event.type === 'outcome' && (event.outcome === 'wait' || event.outcome === 'ask'),
    outcomeBlocked: ({ event }) => event.type === 'outcome' && event.outcome === 'blocked',
    noProgress: ({ event }) => event.type === 'stall' && event.noProgress,
    resumeStalled: ({ event }) =>
      event.type === 'nudge' && event.room && event.unchangedNudges >= NUDGES_BEFORE_STALL,
    resumeWithRoom: ({ event }) => event.type === 'nudge' && event.room,
    currentDeadline: ({ context, event }) =>
      (event.type === 'clearDue' || event.type === 'deferWake') &&
      event.dueAt === context.nextActionAt &&
      event.dueAt <= event.now &&
      (event.type !== 'deferWake' || event.nextAt > event.now),
  },
});

const refusedClosed = { type: 'refused', params: { reason: 'closed' } } as const;
const ignoredDeadline = { type: 'ignored', params: { reason: 'stale_deadline' } } as const;
const advance = model.assign({
  revision: ({ context, event }) =>
    context.revision + (event.type === 'update' && !event.changed ? 0 : 1),
  nextActionAt: ({ context, event }) =>
    event.type === 'resume' && event.nextActionAt !== undefined
      ? event.nextActionAt
      : event.type === 'update' ||
          event.type === 'outcome' ||
          event.type === 'open' ||
          event.type === 'reopen'
        ? event.nextActionAt
        : context.nextActionAt,
});
const stopsWaking = model.assign({ nextActionAt: null });
const active = model.createStateConfig({
  on: {
    stop: { target: '#work-item.pausing', actions: [advance, 'applied'] },
    pause: [
      { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
      { target: '#work-item.pausing', actions: [advance, 'applied'] },
    ],
    open: { actions: { type: 'refused', params: { reason: 'unsupported_event' } } },
    checkUpdate: [
      { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
      { actions: 'applied' },
    ],
    update: [
      { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
      {
        guard: 'missingWaitingData',
        actions: { type: 'refused', params: { reason: 'waiting_data' } },
      },
      {
        guard: 'missingBlockedData',
        actions: { type: 'refused', params: { reason: 'blocked_data' } },
      },
      { guard: 'updateOpen', target: '#work-item.open', actions: [advance, 'applied'] },
      { guard: 'updateWaiting', target: '#work-item.waiting', actions: [advance, 'applied'] },
      { guard: 'updateBlocked', target: '#work-item.blocked', actions: [advance, 'applied'] },
    ],
    close: [
      { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
      {
        guard: 'missingCloseEvidence',
        actions: { type: 'refused', params: { reason: 'close_evidence' } },
      },
      {
        guard: 'closeDone',
        target: '#work-item.done',
        actions: [advance, 'applied', 'itemClosed'],
      },
      { target: '#work-item.cancelled', actions: [advance, 'applied', 'itemClosed'] },
    ],
    outcome: [
      {
        guard: 'missingWaitFacts',
        actions: { type: 'refused', params: { reason: 'outcome_wait' } },
      },
      {
        guard: 'missingContinueFacts',
        actions: { type: 'refused', params: { reason: 'outcome_continue' } },
      },
      {
        guard: 'missingDoneFacts',
        actions: { type: 'refused', params: { reason: 'outcome_done' } },
      },
      {
        guard: 'missingBlockedFacts',
        actions: { type: 'refused', params: { reason: 'outcome_blocked' } },
      },
      { guard: 'missingAskFacts', actions: { type: 'refused', params: { reason: 'outcome_ask' } } },
      {
        guard: 'outcomeDone',
        target: '#work-item.done',
        actions: [advance, 'applied', 'itemClosed'],
      },
      { guard: 'outcomeWaiting', target: '#work-item.waiting', actions: [advance, 'applied'] },
      { guard: 'outcomeBlocked', target: '#work-item.blocked', actions: [advance, 'applied'] },
      { target: '#work-item.open', actions: [advance, 'applied'] },
    ],
    stall: [
      {
        guard: 'noProgress',
        target: '#work-item.blocked',
        actions: [advance, stopsWaking, 'applied', 'itemStalled'],
      },
      { actions: { type: 'ignored', params: { reason: 'no_stall' } } },
    ],
    clearDue: [
      { guard: 'currentDeadline', actions: [assign({ nextActionAt: null }), 'applied'] },
      { actions: ignoredDeadline },
    ],
    nudge: { actions: { type: 'ignored', params: { reason: 'not_in_progress' } } },
    deferWake: [
      {
        guard: 'currentDeadline',
        actions: [
          assign({
            nextActionAt: ({ context, event }) =>
              event.type === 'deferWake' ? event.nextAt : context.nextActionAt,
          }),
          'applied',
        ],
      },
      { actions: ignoredDeadline },
    ],
  },
});
const inProgress = model.createStateConfig({
  on: {
    ...active.on,
    nudge: [
      {
        guard: 'resumeStalled',
        target: '#work-item.blocked',
        actions: [advance, stopsWaking, 'applied', 'itemStalled'],
      },
      { guard: 'resumeWithRoom', actions: ['applied', 'itemNudged'] },
      {
        actions: [
          assign({
            nextActionAt: ({ event }) => (event.type === 'nudge' ? event.now : null),
          }),
          'applied',
        ],
      },
    ],
  },
});
const terminal = model.createStateConfig({
  on: {
    open: { actions: refusedClosed },
    checkUpdate: { actions: refusedClosed },
    update: { actions: refusedClosed },
    close: { actions: refusedClosed },
    reopen: [
      { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
      { guard: 'reopenOpen', target: '#work-item.open', actions: [advance, 'applied'] },
      { guard: 'reopenWaiting', target: '#work-item.waiting', actions: [advance, 'applied'] },
      { guard: 'reopenBlocked', target: '#work-item.blocked', actions: [advance, 'applied'] },
    ],
    outcome: { actions: refusedClosed },
    stall: { actions: refusedClosed },
    nudge: { actions: { type: 'ignored', params: { reason: 'not_in_progress' } } },
    clearDue: { actions: ignoredDeadline },
    deferWake: { actions: ignoredDeadline },
  },
});

export const workItemMachine = model.createMachine({
  id: 'work-item',
  initial: 'absent',
  context: { revision: 0, nextActionAt: null },
  on: { '*': { actions: { type: 'refused', params: { reason: 'unsupported_event' } } } },
  states: {
    absent: { on: { open: { target: 'open', actions: [advance, 'applied'] } } },
    open: inProgress,
    waiting: active,
    blocked: active,
    pausing: {
      on: {
        stop: { target: 'pausing', actions: [advance, 'applied'] },
        quiescent: [
          { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
          { target: 'paused', actions: [advance, 'applied'] },
        ],
        clearDue: { actions: ignoredDeadline },
        deferWake: { actions: ignoredDeadline },
        '*': { actions: { type: 'refused', params: { reason: 'paused' } } },
      },
    },
    paused: {
      on: {
        stop: { target: 'pausing', actions: [advance, 'applied'] },
        resume: [
          { guard: 'staleRevision', actions: { type: 'refused', params: { reason: 'revision' } } },
          { guard: 'resumeOpen', target: 'open', actions: [advance, 'applied'] },
          { guard: 'resumeWaiting', target: 'waiting', actions: [advance, 'applied'] },
          { guard: 'resumeBlocked', target: 'blocked', actions: [advance, 'applied'] },
        ],
        clearDue: { actions: ignoredDeadline },
        deferWake: { actions: ignoredDeadline },
        '*': { actions: { type: 'refused', params: { reason: 'paused' } } },
      },
    },
    done: terminal,
    cancelled: terminal,
  },
});

export const workItemMachineDescriptor = Object.freeze({
  machineId: 'work-item',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/work/work-items.ts#WorkItems',
  lifetime: 'durable-application',
  source: 'server/work/work-items.machine.ts#workItemMachine',
  invariants: [
    'test/work/work-items.test.ts',
    'scripts/spikes/work-items-machine.test.ts',
    'scripts/spikes/s103-work-items.test.ts',
  ],
  recovery:
    'Durable. Decode canonical work_items columns with row codec v1; no actor snapshot is persisted. Check work_item_actions receipts before transitions. No actor or timer resumes; unsupported or corrupt rows refuse.',
} as const);

const epoch = z.number().int().positive().safe().max(8_640_000_000_000_000);
const canonical = z
  .object({
    status: z.enum(workItemStatuses),
    revision: z.number().int().positive().safe(),
    nextActionAt: epoch.nullable(),
    closed: epoch.nullable(),
  })
  .refine((row) => (row.status === 'done' || row.status === 'cancelled') === (row.closed !== null));

export class WorkItemLifecycleError extends Error {
  readonly code: string;
  readonly recovery: string;
  constructor(code: string, message: string, recovery: string) {
    super(message);
    this.name = 'WorkItemLifecycleError';
    this.code = code;
    this.recovery = recovery;
  }
}

export function restoreWorkItem(
  row: unknown,
  modelVersion: unknown = workItemMachineDescriptor.modelVersion,
): SnapshotFrom<typeof workItemMachine> {
  const parsed = canonical.safeParse(row);
  if (modelVersion !== workItemMachineDescriptor.modelVersion || !parsed.success) {
    throw new WorkItemLifecycleError(
      'work_item_recovery',
      'This work item has unsupported or corrupt lifecycle data. Nothing was saved.',
      'inspect_canonical_row',
    );
  }
  return workItemMachine.resolveState({
    value: parsed.data.status,
    context: { revision: parsed.data.revision, nextActionAt: parsed.data.nextActionAt },
  });
}

export function mapWorkItemActions(
  actions: ReadonlyArray<{ type: string; params?: unknown }>,
):
  | { disposition: 'applied'; effects: WorkItemEffect[] }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: Ignore } {
  let disposition:
    | { disposition: 'applied' }
    | { disposition: 'refused'; reason: Refusal }
    | { disposition: 'ignored'; reason: Ignore }
    | undefined;
  const effects: WorkItemEffect[] = [];
  for (const action of actions) {
    if (action.type === 'itemClosed' && action.params === undefined)
      effects.push({ type: 'item.closed' });
    else if (action.type === 'itemStalled' && action.params === undefined)
      effects.push({ type: 'item.stalled' });
    else if (action.type === 'itemNudged' && action.params === undefined)
      effects.push({ type: 'item.nudge' });
    else {
      if (disposition)
        throw new Error('A work-item transition returned more than one disposition.');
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
            .object({ reason: z.enum(['stale_deadline', 'no_stall', 'not_in_progress']) })
            .strict()
            .parse(action.params).reason,
        };
      else throw new Error(`Unsupported work-item action: ${action.type}.`);
    }
  }
  if (!disposition || (disposition.disposition !== 'applied' && effects.length))
    throw new Error('A work-item transition returned invalid effects or no disposition.');
  return disposition.disposition === 'applied' ? { ...disposition, effects } : disposition;
}

export function decideWorkItem(row: unknown, event: WorkItemEvent): WorkItemDecision {
  let current: SnapshotFrom<typeof workItemMachine>;
  if (row === null && event.type === 'open') {
    const [initial, actions] = initialTransition(workItemMachine);
    if (actions.length) throw new Error('Work-item initialization must not dispatch effects.');
    current = initial;
  } else current = restoreWorkItem(row);
  const [next, actions] = transition(workItemMachine, current, event);
  const mapped = mapWorkItemActions(actions);
  if (mapped.disposition !== 'applied') return mapped;
  const state = z.enum(workItemStatuses).parse(next.value);
  return {
    ...mapped,
    status: state,
    revision: next.context.revision,
    nextActionAt: next.context.nextActionAt,
  };
}
