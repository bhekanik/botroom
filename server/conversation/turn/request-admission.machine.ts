import { setup, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';

export type AdmissionPhase =
  | 'accepting'
  | 'committing'
  | 'admitted'
  | 'submitting'
  | 'submitted'
  | 'aborted'
  | 'failed';
export type AdmissionEvent =
  | {
      type:
        | 'commitStarted'
        | 'committed'
        | 'commitFailed'
        | 'configureFailed'
        | 'deliveryRefused'
        | 'submitStarted'
        | 'submitted'
        | 'submitFailed';
    }
  | { type: 'stopCheck'; captured: number; current: number };
export type AdmissionEffect = 'cancelRun' | 'failRun' | 'dropActive' | 'abortConversation';
type Refusal = 'closed' | 'unsupported_event';
export type AdmissionDecision =
  | { disposition: 'applied'; phase: AdmissionPhase; effects: AdmissionEffect[] }
  | { disposition: 'refused'; reason: Refusal }
  | { disposition: 'ignored'; reason: 'already_closed' };

const model = setup({
  types: {} as { events: AdmissionEvent },
  guards: {
    epochMoved: ({ event }) => event.type === 'stopCheck' && event.current !== event.captured,
  },
  actions: {
    applied: () => {},
    refused: (_args, _params: { reason: Refusal }) => {},
    ignored: () => {},
    cancelRun: () => {},
    failRun: () => {},
    dropActive: () => {},
    abortConversation: () => {},
  },
});

const refuse = (reason: Refusal) => ({ type: 'refused', params: { reason } }) as const;
const stopped = (effects: readonly AdmissionEffect[]) =>
  ({
    guard: 'epochMoved',
    target: '#request-admission.aborted',
    actions: ['applied', ...effects],
  }) as const;
const clear = { actions: 'applied' } as const;
const closed = model.createStateConfig({
  on: { stopCheck: { actions: 'ignored' }, '*': { actions: refuse('closed') } },
});

export const requestAdmissionMachine = model.createMachine({
  id: 'request-admission',
  initial: 'accepting',
  on: { '*': { actions: refuse('unsupported_event') } },
  states: {
    accepting: {
      on: {
        stopCheck: [stopped([]), clear],
        commitStarted: { target: 'committing', actions: 'applied' },
      },
    },
    committing: {
      on: {
        stopCheck: [stopped([]), clear],
        committed: { target: 'admitted', actions: 'applied' },
        commitFailed: { target: 'failed', actions: 'applied' },
      },
    },
    admitted: {
      on: {
        stopCheck: [stopped(['cancelRun']), clear],
        configureFailed: { target: 'failed', actions: ['applied', 'failRun'] },
        deliveryRefused: { target: 'aborted', actions: ['applied', 'cancelRun'] },
        submitStarted: { target: 'submitting', actions: 'applied' },
      },
    },
    submitting: {
      on: {
        deliveryRefused: { target: 'aborted', actions: ['applied', 'dropActive', 'cancelRun'] },
        submitted: { target: 'submitted', actions: 'applied' },
        submitFailed: { target: 'failed', actions: ['applied', 'dropActive', 'failRun'] },
      },
    },
    submitted: { on: { stopCheck: [stopped(['cancelRun', 'abortConversation']), clear] } },
    aborted: closed,
    failed: closed,
  },
});

const phases = [
  'accepting',
  'committing',
  'admitted',
  'submitting',
  'submitted',
  'aborted',
  'failed',
] as const;

export function decideAdmission(phase: AdmissionPhase, event: AdmissionEvent): AdmissionDecision {
  if (!phases.includes(phase)) return { disposition: 'refused', reason: 'unsupported_event' };
  const current: SnapshotFrom<typeof requestAdmissionMachine> =
    requestAdmissionMachine.resolveState({ value: phase });
  const [next, actions] = transition(requestAdmissionMachine, current, event);
  const effects: AdmissionEffect[] = [];
  let outcome:
    | { disposition: 'applied' }
    | { disposition: 'refused'; reason: Refusal }
    | { disposition: 'ignored'; reason: 'already_closed' }
    | undefined;
  for (const action of actions) {
    if (
      action.type === 'cancelRun' ||
      action.type === 'failRun' ||
      action.type === 'dropActive' ||
      action.type === 'abortConversation'
    )
      effects.push(action.type);
    else if (action.type === 'applied') outcome = { disposition: 'applied' };
    else if (action.type === 'ignored')
      outcome = { disposition: 'ignored', reason: 'already_closed' };
    else if (action.type === 'refused') {
      const reason = (action.params as { reason?: unknown } | undefined)?.reason;
      if (reason !== 'closed' && reason !== 'unsupported_event')
        throw new Error('An admission refusal named no known reason.');
      outcome = { disposition: 'refused', reason };
    } else throw new Error(`Unsupported admission action: ${action.type}.`);
  }
  if (!outcome) throw new Error('An admission transition returned no disposition.');
  if (outcome.disposition !== 'applied') return outcome;
  const nextPhase = phases.find((known) => known === next.value);
  if (!nextPhase) throw new Error('An admission transition reached an unknown phase.');
  return { disposition: 'applied', phase: nextPhase, effects };
}

export type SlotFacts = {
  requestId: string;
  content: string;
  source: string;
  words: string;
  account: string;
  model: unknown;
  retryOf: unknown;
  retryFrom: unknown;
  edited: boolean;
  handoffResend: boolean;
  reply: unknown;
  attachmentIds: readonly unknown[];
};
export type SlotDecision = 'start' | 'join' | 'wait' | 'refuse';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function decideAdmissionSlot(
  holder: SlotFacts | null,
  incoming: SlotFacts & { hasParentRun: boolean },
): SlotDecision {
  if (!holder) return 'start';
  if (holder.requestId !== incoming.requestId) {
    const plainOwnerMessage =
      incoming.source === 'owner' &&
      holder.source === 'owner' &&
      holder.words === incoming.words &&
      incoming.account === holder.account &&
      !incoming.hasParentRun &&
      !incoming.retryOf &&
      !incoming.model &&
      !incoming.edited &&
      !incoming.handoffResend &&
      !incoming.attachmentIds.length;
    return plainOwnerMessage ? 'wait' : 'refuse';
  }
  const repeat =
    holder.content === incoming.content &&
    holder.source === incoming.source &&
    holder.words === incoming.words &&
    holder.account === incoming.account &&
    holder.retryOf === incoming.retryOf &&
    holder.edited === incoming.edited &&
    holder.handoffResend === incoming.handoffResend &&
    same(holder.retryFrom, incoming.retryFrom) &&
    same(holder.model, incoming.model) &&
    same(holder.attachmentIds, incoming.attachmentIds) &&
    same(holder.reply, incoming.reply);
  return repeat ? 'join' : 'refuse';
}

export const requestAdmissionMachineDescriptor = Object.freeze({
  machineId: 'request-admission',
  engine: 'xstate-v5',
  modelVersion: 1,
  owner: 'server/conversation/turn/admission.ts#createAdmission',
  lifetime: 'local-resource',
  source: 'server/conversation/turn/request-admission.machine.ts#requestAdmissionMachine',
  invariants: [
    'test/conversation/request-admission.test.ts',
    'test/conversation/steering-input.test.ts',
  ],
  recovery:
    'Local to one submit call. A restart drops the attempt; the durable run row, input receipt, Stop epoch and dispatch ledger decide what recovery repeats. The model never resumes an admission.',
} as const);
