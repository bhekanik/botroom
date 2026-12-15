import { object, optional, priority, text, when } from './work-item-fields.ts';
import {
  WORK_STATUSES,
  WORK_ACTIVE,
  WORK_AUTHORITIES,
  WORK_OUTCOMES,
  WORK_LIMITS,
} from './work-item-records.ts';
import type {
  WorkStatus,
  ActiveWorkStatus,
  WorkAuthority,
  WorkOutcome,
  WorkOpenArgs,
  RunOutcomeArgs,
  WorkUpdateArgs,
  WorkCloseArgs,
  WorkItemRow,
} from './work-item-records.ts';
import type { Clock } from './units.ts';

export function outcomeInput(args: unknown, runId: string | undefined) {
  const input = object(
    args,
    ['outcome', 'reason', 'workItemId', 'nextAction', 'waitingOn', 'wakeAt', 'evidence'],
    'run outcome',
  ) as RunOutcomeArgs;
  if (typeof runId !== 'string' || !runId) throw new Error('A run outcome needs the current run.');
  const result = outcome(input.outcome);
  const reason = optional(input.reason, WORK_LIMITS.nextAction, 'Reason');
  if (!reason) throw new Error('Say why this run ended with this outcome.');
  if (input.workItemId !== undefined && (typeof input.workItemId !== 'string' || !input.workItemId))
    throw new Error('workItemId must be a work item id.');
  return { input, result, reason };
}
export function outcomeFields(input: RunOutcomeArgs) {
  const nextAction = optional(input.nextAction, WORK_LIMITS.nextAction, 'Next action');
  const waitingOn = optional(input.waitingOn, WORK_LIMITS.waitingOn, 'Waiting on');
  const wakeAt = when(input.wakeAt);
  const evidence = optional(input.evidence, WORK_LIMITS.evidence, 'Evidence');
  return {
    nextAction,
    waitingOn,
    wakeAt,
    evidence,
    facts: {
      hasNextAction: !!nextAction,
      hasWaitingOn: !!waitingOn,
      hasWakeAt: wakeAt !== null,
      hasEvidence: !!evidence,
    },
  };
}

const STATUS = new Set<unknown>(WORK_STATUSES);
const ACTIVE = new Set<unknown>(WORK_ACTIVE);
const AUTHORITY = new Set<unknown>(WORK_AUTHORITIES);
const OUTCOME = new Set<unknown>(WORK_OUTCOMES);

function status(value: unknown, label = 'Status'): WorkStatus {
  if (!STATUS.has(value)) throw new Error(`${label} must be one of ${WORK_STATUSES.join(', ')}.`);
  return value as WorkStatus;
}
function activeStatus(value: unknown, label = 'Status'): ActiveWorkStatus {
  if (!ACTIVE.has(value))
    throw new Error(
      `${label} must be open, waiting or blocked. Use work_close for done or cancelled.`,
    );
  return value as ActiveWorkStatus;
}
function authority(value: unknown): WorkAuthority {
  if (!AUTHORITY.has(value))
    throw new Error(`Authority must be one of ${WORK_AUTHORITIES.join(', ')}.`);
  return value as WorkAuthority;
}
export function outcome(value: unknown): WorkOutcome {
  if (!OUTCOME.has(value)) throw new Error(`Outcome must be one of ${WORK_OUTCOMES.join(', ')}.`);
  return value as WorkOutcome;
}

export function openInput(args: unknown): WorkOpenArgs {
  const input: WorkOpenArgs = object(
    args,
    [
      'title',
      'doneWhen',
      'kind',
      'nextAction',
      'nextActionAt',
      'waitingOn',
      'authority',
      'priority',
      'dedupeKey',
    ],
    'work item',
  );
  if (!input.doneWhen)
    throw new Error('doneWhen is required: what must be true for this work to be finished?');
  return input;
}

export function openFields(input: WorkOpenArgs) {
  return {
    title: text(input.title, WORK_LIMITS.title, 'Title'),
    kind: optional(input.kind, WORK_LIMITS.kind, 'Kind') ?? 'task',
    doneWhen: text(input.doneWhen, WORK_LIMITS.doneWhen, 'doneWhen'),
    nextAction: optional(input.nextAction, WORK_LIMITS.nextAction, 'Next action'),
    nextActionAt: when(input.nextActionAt),
    waitingOn: optional(input.waitingOn, WORK_LIMITS.waitingOn, 'Waiting on'),
    authority: input.authority === undefined ? 'read' : authority(input.authority),
    priority: priority(input.priority),
    dedupeKey: optional(input.dedupeKey, WORK_LIMITS.dedupeKey, 'Dedupe key'),
  };
}

export function updateInput(args: unknown): WorkUpdateArgs {
  const input = object(
    args,
    [
      'id',
      'expectedRevision',
      'title',
      'kind',
      'status',
      'doneWhen',
      'nextAction',
      'nextActionAt',
      'waitingOn',
      'authority',
      'priority',
      'evidence',
    ],
    'work update',
  ) as WorkUpdateArgs;
  if (typeof input.id !== 'string' || !input.id) throw new Error('Choose the work item id.');
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
    throw new Error('Read the current work item and send its exact revision.');
  return input;
}

export function updateFields(row: WorkItemRow, input: WorkUpdateArgs, now: Clock) {
  const nextStatus =
    input.status === undefined ? (row.status as ActiveWorkStatus) : activeStatus(input.status);
  const nextAction =
    input.nextAction === undefined
      ? row.nextAction
      : optional(input.nextAction, WORK_LIMITS.nextAction, 'Next action');
  const nextActionAt =
    input.nextActionAt === undefined ? row.nextActionAt : when(input.nextActionAt);
  const waitingOn =
    input.waitingOn === undefined
      ? row.waitingOn
      : optional(input.waitingOn, WORK_LIMITS.waitingOn, 'Waiting on');
  const at = now();
  const next = {
    title: input.title === undefined ? row.title : text(input.title, WORK_LIMITS.title, 'Title'),
    kind:
      input.kind === undefined
        ? row.kind
        : (optional(input.kind, WORK_LIMITS.kind, 'Kind') ?? 'task'),
    status: nextStatus,
    doneWhen:
      input.doneWhen === undefined
        ? row.doneWhen
        : text(input.doneWhen, WORK_LIMITS.doneWhen, 'doneWhen'),
    nextAction,
    nextActionAt,
    waitingOn,
    authority: input.authority === undefined ? row.authority : authority(input.authority),
    priority: input.priority === undefined ? row.priority : priority(input.priority),
    evidence:
      input.evidence === undefined
        ? row.evidence
        : optional(input.evidence, WORK_LIMITS.evidence, 'Evidence'),
  };
  const changed = Object.entries(next).some(
    ([key, value]) => (row[key as keyof WorkItemRow] ?? null) !== (value ?? null),
  );
  return { next, nextAction, nextActionAt, waitingOn, at, changed };
}

export function closeInput(args: unknown) {
  const input = object(
    args,
    ['id', 'expectedRevision', 'status', 'evidence', 'pick'],
    'work close',
  ) as WorkCloseArgs;
  if (typeof input.id !== 'string' || !input.id) throw new Error('Choose the work item id.');
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
    throw new Error('Read the current work item and send its exact revision.');
  if (!['done', 'cancelled'].includes(input.status)) throw new Error('Close as done or cancelled.');
  const evidence = text(input.evidence, WORK_LIMITS.evidence, 'Evidence or reason');
  const pick = optional(input.pick, WORK_LIMITS.evidence, 'Pick');
  return { input, evidence, pick };
}
