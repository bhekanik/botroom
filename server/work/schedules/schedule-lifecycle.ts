import type { Milliseconds, Timestamp } from '../units.ts';

type DueSource = 'none' | 'upcoming' | 'resume' | 'keep';
type Refused = { refuse: 'no_future'; enabled?: never; nextDue?: never };
type CreatePlan = Refused | { refuse?: never; enabled: true; nextDue: Timestamp | null };
type WritePlan =
  | Refused
  | {
      refuse?: never;
      enabled: boolean;
      authorize: boolean;
      due: DueSource;
      resetDay: boolean;
      cancelPending: boolean;
    };
type EnablementPlan = {
  enabled: boolean;
  authorize: boolean;
  due: DueSource;
  cancelPending: boolean;
};

export function planScheduleCreate({
  event,
  upcoming,
}: {
  event: boolean;
  upcoming: Timestamp | null | undefined;
}): CreatePlan {
  if (!event && !upcoming) return { refuse: 'no_future' };
  return { enabled: true, nextDue: event ? null : (upcoming as Timestamp) };
}

export function planScheduleWrite({
  specChanged,
  wasEnabled,
  wantEnabled,
  event,
  hasFuture,
}: Record<
  'specChanged' | 'wasEnabled' | 'wantEnabled' | 'event' | 'hasFuture',
  boolean
>): WritePlan {
  if (specChanged && !event && !hasFuture) return { refuse: 'no_future' };
  const resuming = wantEnabled && !wasEnabled;
  const enabled = wantEnabled && (event || hasFuture);
  return {
    enabled,
    authorize: enabled && (specChanged || resuming),
    due: event ? 'none' : specChanged ? 'upcoming' : resuming ? 'resume' : 'keep',
    resetDay: specChanged,
    cancelPending: specChanged || !enabled,
  };
}

export function planScheduleEnablement({
  wantEnabled,
  event,
}: {
  wantEnabled: boolean;
  event: boolean;
}): EnablementPlan {
  return {
    enabled: wantEnabled,
    authorize: wantEnabled,
    due: event ? 'none' : wantEnabled ? 'resume' : 'keep',
    cancelPending: !wantEnabled,
  };
}
export function resumeRefusal({
  wantEnabled,
  event,
  nextDue,
}: {
  wantEnabled: boolean;
  event: boolean;
  nextDue: Timestamp | null;
}): 'expired' | null {
  return wantEnabled && !event && nextDue === null ? 'expired' : null;
}

export function advanceSchedule(nextDue: Timestamp | null) {
  return { nextDue, enabled: nextDue === null ? 0 : 1 };
}

export const SCHEDULE_COLUMNS = ['prompt', 'spec', 'enabled', 'nextDue', 'lastDay'];

export const occurrenceTransitions = Object.freeze({
  pending: Object.freeze({
    submit: 'submitted',
    suppress: 'suppressed',
    block: 'blocked',
    cancel: 'cancelled',
    miss: 'missed',
  }),
  cancelled: Object.freeze({ submit: 'submitted' }),
  submitted: Object.freeze({}),
  missed: Object.freeze({}),
  suppressed: Object.freeze({}),
  blocked: Object.freeze({}),
});
export const OCCURRENCE_EXPIRY_MS = 86400_000;
export type OccurrenceStatus = keyof typeof occurrenceTransitions;
export type OccurrenceEvent = keyof typeof occurrenceTransitions.pending;
export function occurrenceOpened(lateMs: Milliseconds): OccurrenceStatus {
  return lateMs > OCCURRENCE_EXPIRY_MS ? 'missed' : 'pending';
}
type OccurrenceMove = { from: OccurrenceStatus[]; to: OccurrenceStatus };
export function occurrenceEvent(event: OccurrenceEvent): OccurrenceMove {
  const from = Object.entries(occurrenceTransitions)
    .filter(([, events]) => event in events)
    .map(([status]) => status) as OccurrenceStatus[];
  const to = new Set(
    from.map(
      (status) =>
        (occurrenceTransitions[status] as Partial<Record<OccurrenceEvent, OccurrenceStatus>>)[
          event
        ],
    ),
  );
  if (to.size !== 1) throw new Error(`Unknown occurrence event: ${event}.`);
  return { from, to: [...to][0]! };
}

export const proposalTransitions = Object.freeze({
  pending: Object.freeze({ approve: 'approved', deny: 'denied' }),
  approved: Object.freeze({}),
  denied: Object.freeze({}),
});
export type ProposalStatus = keyof typeof proposalTransitions;
type ProposalAnswer =
  | { disposition: 'applied'; status: 'approved' | 'denied' }
  | { disposition: 'refused'; reason: 'answered' };
export function answerProposal(status: ProposalStatus, approved: boolean): ProposalAnswer {
  const to = (
    proposalTransitions[status] as Partial<typeof proposalTransitions.pending> | undefined
  )?.[approved ? 'approve' : 'deny'];
  return to
    ? { disposition: 'applied', status: to }
    : { disposition: 'refused', reason: 'answered' };
}

export const changeTransitions = Object.freeze({
  pending: Object.freeze({ approve: 'applied', deny: 'denied' }),
  applied: Object.freeze({}),
  denied: Object.freeze({}),
  stale: Object.freeze({}),
});
export type ChangeStatus = keyof typeof changeTransitions;
type ChangeAnswer =
  | { disposition: 'applied'; status: 'applied' | 'denied' }
  | { disposition: 'replayed' }
  | { disposition: 'refused'; reason: 'stale' | 'answered' };
export function answerChange(status: ChangeStatus, approved: boolean): ChangeAnswer {
  if (status === 'pending')
    return {
      disposition: 'applied',
      status: changeTransitions.pending[approved ? 'approve' : 'deny'],
    };
  if (status === (approved ? 'applied' : 'denied')) return { disposition: 'replayed' };
  return { disposition: 'refused', reason: status === 'stale' ? 'stale' : 'answered' };
}
export function settleChangeApply(error: unknown): 'stale' | null {
  return (error as { stale?: unknown } | null | undefined)?.stale ? 'stale' : null;
}
