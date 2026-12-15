import { z } from './schema.ts';
import type {
  Doctor as Overview,
  DoctorCase as Detail,
  DoctorRan as Ran,
  DoctorSettingsSaved as Saved,
  DoctorSkipped as Skipped,
} from '../generated/api-types.generated.ts';

const Count = z.number().int().nonnegative().safe();
const Time = z.number().finite();
const Settings = z.looseObject({ enabled: z.boolean(), revision: Count });
const Counts = z.looseObject({
  checked: Count,
  found: Count,
  retried: Count,
  judged: Count.optional(),
});
const Nightly = z.looseObject({
  time: z.string(),
  timezone: z.string().nullable(),
  status: z.string(),
  revision: Count,
  last: Counts.extend({ at: Time }).nullable(),
});
const Case = z.looseObject({
  id: z.string(),
  status: z.string(),
  kind: z.string(),
  failure: z.string(),
  reason: z.string().nullable(),
  attempts: Count,
  maxAttempts: Count,
  nextAt: Time.nullable(),
  created: Time,
  updated: Time,
  mine: z.boolean(),
  private: z.boolean(),
  chat: z.looseObject({ id: z.string(), botId: z.string(), title: z.string() }).nullable(),
  bot: z.looseObject({ id: z.string(), name: z.string(), face: z.unknown().optional() }).nullable(),
  judgement: z
    .looseObject({ decision: z.string(), reason: z.string().nullable(), withheld: z.boolean() })
    .nullable(),
});
const Event = z.looseObject({
  id: Count,
  at: Time,
  type: z.string(),
  attempt: Count.optional(),
  due: Time.nullable().optional(),
  runId: z.string().nullable().optional(),
  kind: z.string().nullable().optional(),
  failure: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  rule: z.string().nullable().optional(),
  by: z.string().nullable().optional(),
  enabled: z.boolean().optional(),
  decision: z.string().nullable().optional(),
  said: z.string().nullable().optional(),
  saidWithheld: z.boolean().optional(),
  note: z.string().nullable().optional(),
  why: z.string().nullable().optional(),
});
export const Doctor = z.looseObject({
  settings: Settings,
  nightly: Nightly.nullable(),
  retention: z.looseObject({ closedCaseDays: Count }),
  heartbeat: z.looseObject({ lastCheckAt: Time.nullable(), nextDueAt: Time.nullable() }),
  summary: z.looseObject({
    days: Count,
    healed: Count,
    waiting: Count,
    gave_up: Count,
    not_retried: Count,
  }),
  cases: z.array(Case),
  next: z.string().nullable(),
  audit: z.array(
    z.looseObject({
      id: Count,
      caseId: z.string().nullable(),
      at: Time,
      type: z.string(),
      enabled: z.boolean().optional(),
      by: z.string().optional(),
    }),
  ),
});
export const DoctorCase = z.looseObject({ case: Case, events: z.array(Event) });
export const DoctorRan = Doctor.extend({ ranNow: Counts });
export const DoctorSettingsSaved = z.union([
  Settings.extend({ auditId: Count }),
  Nightly.extend({ auditId: Count }),
]);
export const DoctorSkipped = z.looseObject({
  skipped: z.literal(true),
  replayed: z.literal(true).optional(),
});

export function parseDoctor(input: unknown): Overview {
  const result = Doctor.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load Doctor. Try again.');
  return result.data;
}
export function parseDoctorCase(input: unknown): Detail {
  const result = DoctorCase.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load this Doctor case. Try again.');
  return result.data;
}
export function parseDoctorRan(input: unknown): Ran {
  const result = DoctorRan.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the Doctor run. Try again.');
  return result.data;
}
export function parseDoctorSettingsSaved(input: unknown): Saved {
  const result = DoctorSettingsSaved.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your Doctor setting. Try again.');
  return result.data;
}
export function parseDoctorSkipped(input: unknown): Skipped {
  const result = DoctorSkipped.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the skipped retry. Try again.');
  return result.data;
}
