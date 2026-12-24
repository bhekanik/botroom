import { z } from './schema.ts';
import type * as Output from '../generated/api-types.generated.ts';

export const ScheduleSpec = z.looseObject({ type: z.string().min(1) });

export const ScheduleDelivery = z.enum(['message', 'call']);
export const ScheduleScript = z.looseObject({
  name: z.string(),
  input: z.record(z.string(), z.unknown()).optional(),
});
export const ScheduleResultSpec = z.discriminatedUnion('type', [
  z.looseObject({
    type: z.literal('once'),
    at: z.union([z.string(), z.number()]),
    delivery: ScheduleDelivery.optional(),
    script: ScheduleScript.optional(),
  }),
  z.looseObject({
    type: z.literal('interval'),
    minutes: z.number(),
    days: z.array(z.number().int()).optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    timezone: z.string().optional(),
    delivery: ScheduleDelivery.optional(),
    script: ScheduleScript.optional(),
  }),
  z.looseObject({
    type: z.literal('daily'),
    time: z.string(),
    timezone: z.string(),
    delivery: ScheduleDelivery.optional(),
    script: ScheduleScript.optional(),
  }),
  z.looseObject({
    type: z.literal('weekly'),
    days: z.array(z.number().int()),
    time: z.string(),
    timezone: z.string(),
    delivery: ScheduleDelivery.optional(),
    script: ScheduleScript.optional(),
  }),
  z.looseObject({
    type: z.literal('monthly'),
    day: z.union([z.number().int(), z.literal('last')]),
    time: z.string(),
    timezone: z.string(),
    delivery: ScheduleDelivery.optional(),
    script: ScheduleScript.optional(),
  }),
  z.looseObject({
    type: z.literal('arrival_watch'),
    source: z.looseObject({ tool: z.string(), args: z.record(z.string(), z.unknown()) }),
    label: z.string(),
    everyMinutes: z.number(),
    workItemId: z.string().optional(),
    standing: z.array(z.string()).optional(),
  }),
]);

export const ScheduleEnding = z.looseObject({
  source: z.enum(['wake', 'schedule', 'helper', 'delegate', 'job']),
  outcome: z.enum(['accepted', 'not_accepted', 'unknown']),
  reasonCode: z.string().nullable(),
  failure: z.string().nullable(),
  provider: z.string().nullable(),
  at: z.number(),
});

export const Schedule = z.looseObject({
  id: z.string().min(1),
  botId: z.string(),
  chatId: z.string(),
  prompt: z.string(),
  spec: ScheduleResultSpec,
  nextDue: z.number().nullable(),
  lastDay: z.string(),
  enabled: z.boolean(),
  revision: z.number().int().nonnegative(),
  runsAsYou: z.boolean(),
  watchProblem: z.literal('read_failed').nullable().optional(),
  watchLastArrival: z.number().nullable().optional(),
  ending: ScheduleEnding.nullable().optional(),
  suppressedBy: z.looseObject({ text: z.string().nullable() }).nullable().optional(),
});
export const ScheduleProposal = z.looseObject({
  id: z.string().min(1),
  chatId: z.string(),
  prompt: z.string(),
  spec: ScheduleResultSpec,
  status: z.string(),
  occurrences: z.array(z.number()),
});
const ScheduleState = z.looseObject({
  prompt: z.string(),
  spec: ScheduleResultSpec,
  enabled: z.boolean(),
});
const ScheduleChangeFields = {
  id: z.string().min(1),
  chatId: z.string(),
  botId: z.string(),
  status: z.string(),
  note: z.string().nullable(),
  created: z.number(),
  decided: z.number().nullable(),
  changes: z.array(
    z.looseObject({
      scheduleId: z.string(),
      action: z.string(),
      revision: z.number().int(),
      before: ScheduleState.nullable(),
      after: ScheduleState.nullable(),
      description: z.looseObject({ before: z.string().nullable(), after: z.string().nullable() }),
    }),
  ),
};
export const ScheduleChange = z.looseObject({ ...ScheduleChangeFields, canDecide: z.boolean() });
export const BotSchedules = z.looseObject({
  schedules: z.array(Schedule),
  proposals: z.array(ScheduleProposal),
  changes: z.array(ScheduleChange),
});

export const SchedulePreview = z.strictObject({ spec: ScheduleSpec });
export const SchedulePreviewed = z.looseObject({ occurrences: z.array(z.number()) });

export const ScheduleCreate = z.strictObject({
  prompt: z.string(),
  spec: ScheduleSpec,
  confirmed: z.literal(true),
  requestId: z.string().min(1).max(160),
});
export const ScheduleCreated = z.looseObject({ schedule: Schedule, replayed: z.boolean() });

export const ScheduleEnable = z.strictObject({ enabled: z.boolean() });
export const ScheduleEdit = z.strictObject({
  prompt: z.string().optional(),
  spec: ScheduleSpec.optional(),
  expectedRevision: z.number().int().nonnegative(),
});
export const ScheduleEdited = z.looseObject({
  schedule: Schedule,
  changed: z.boolean(),
  auditId: z.number().int().nullable(),
  revision: z.number().int().nonnegative(),
});
export const ScheduleDelete = z.strictObject({
  expectedRevision: z.number().int().nonnegative().optional(),
});
export const ScheduleDeleted = z.looseObject({
  deleted: z.literal(true),
  botId: z.string(),
  auditId: z.number().int(),
  revision: z.number().int().nonnegative(),
});

export const ScheduleStanding = z.strictObject({
  standing: z.array(z.string().min(1).max(40)).max(4),
  expectedRevision: z.number().int().nonnegative(),
});
export const ScheduleStandingSet = z.looseObject({
  schedule: Schedule,
  changed: z.boolean(),
  revision: z.number().int().nonnegative(),
});
export const StandingAction = z.looseObject({
  id: z.string().min(1),
  watchId: z.string(),
  botId: z.string(),
  tool: z.string(),
  words: z.string(),
  undoable: z.boolean(),
  undoneAt: z.number().nullable(),
  created: z.number(),
});
export const StandingUndone = z.looseObject({ action: StandingAction });

export const ScheduleRun = z.strictObject({ operationId: z.string().min(1).max(160) });
export const ScheduleSnooze = z.strictObject({
  operationId: z.string().min(1).max(160),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
});
export const ScheduleSkip = z.strictObject({ operationId: z.string().min(1).max(160) });
export const ScheduleRunStarted = z.looseObject({
  scheduleId: z.string().min(1),
  occurrenceId: z.string().min(1),
  replayed: z.boolean(),
});

export const GoalAction = z.strictObject({ action: z.enum(['stop', 'raise']) });
export const GoalActed = z.looseObject({
  workItemId: z.string(),
  state: z.enum(['working', 'limit', 'ended']),
  spentMicros: z.number(),
  spendLimitMicros: z.number(),
  endsAt: z.number(),
  endReason: z.string().nullable(),
});

export const ScheduleDecision = z.strictObject({ approved: z.boolean() });
export const ScheduleDecided = z.looseObject({
  schedule: Schedule.nullable(),
  approved: z.boolean(),
});
export const ScheduleChangeDecided = z.looseObject(ScheduleChangeFields);

export function parseSchedulePreviewed(input: unknown): Output.SchedulePreviewed {
  const result = SchedulePreviewed.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the schedule preview. Try again.');
  return result.data;
}

export function parseScheduleCreated(input: unknown): Output.ScheduleCreated {
  const result = ScheduleCreated.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the schedule. Reload Schedules before trying again.');
  return result.data;
}

export function parseSchedule(input: unknown): Output.Schedule {
  const result = Schedule.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the schedule change. Reload Schedules before trying again.');
  return result.data;
}

export function parseScheduleEdited(input: unknown): Output.ScheduleEdited {
  const result = ScheduleEdited.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the schedule edit. Reload Schedules before trying again.');
  return result.data;
}

export function parseScheduleDeleted(input: unknown): Output.ScheduleDeleted {
  const result = ScheduleDeleted.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the deletion. Reload Schedules before trying again.');
  return result.data;
}

export function parseScheduleStandingSet(input: unknown): Output.ScheduleStandingSet {
  const result = ScheduleStandingSet.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the change. Reload the watch before trying again.');
  return result.data;
}

export function parseStandingUndone(input: unknown): Output.StandingUndone {
  const result = StandingUndone.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the undo. Check Settings before trying again.');
  return result.data;
}

export function parseScheduleDecided(input: unknown): Output.ScheduleDecided {
  const result = ScheduleDecided.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm the schedule decision. Reload the request before trying again.',
    );
  return result.data;
}

export function parseScheduleChangeDecided(input: unknown): Output.ScheduleChangeDecided {
  const result = ScheduleChangeDecided.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm the schedule changes. Reload the request before trying again.',
    );
  return result.data;
}

export function parseScheduleRunStarted(input: unknown): Output.ScheduleRunStarted {
  const result = ScheduleRunStarted.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the run. Check the conversation before trying again.');
  return result.data;
}

export function parseGoalActed(input: unknown): Output.GoalActed {
  const result = GoalActed.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the change to this goal. Reload before trying again.');
  return result.data;
}
