import { z } from 'zod';
import { digest } from './digest.ts';

export const ENROLLMENT_STEPS = ['code', 'helper', 'checks', 'connect', 'service'] as const;
export const STEP_STATUSES = ['running', 'done', 'failed'] as const;
export type EnrollmentStepId = (typeof ENROLLMENT_STEPS)[number];
export type EnrollmentStep = {
  id: EnrollmentStepId;
  status: (typeof STEP_STATUSES)[number];
  detail?: string;
  fix?: string;
};
export type EnrollmentProgressView = {
  id: string;
  expires: number;
  steps: EnrollmentStep[];
  workerId: string | null;
};
export type EnrollmentPlan = { access: string; capabilities: string[] };
type Entry = {
  account: string;
  plan: EnrollmentPlan;
  expires: number;
  steps: Map<EnrollmentStepId, EnrollmentStep>;
  workerId: string | null;
};

const KEEP_AFTER_EXPIRY_MS = 30 * 60_000;
const MAX_ENTRIES = 200;
const TEXT_LIMIT = 300;
const INVALID = 'Enrollment code is invalid, expired or already used.';

const idOf = (hash: string) => hash.slice(0, 16);
const trimmed = z
  .string()
  .transform((value) => value.trim().slice(0, TEXT_LIMIT))
  .optional();
const StepReport = z.object({
  id: z.enum(ENROLLMENT_STEPS),
  status: z.enum(STEP_STATUSES),
  detail: trimmed,
  fix: trimmed,
});

export class EnrollmentProgress {
  private entries = new Map<string, Entry>();

  begin(hash: string, account: string, plan: EnrollmentPlan, expires: number, now: number): string {
    for (const [key, entry] of this.entries)
      if (entry.expires + KEEP_AFTER_EXPIRY_MS < now) this.entries.delete(key);
    while (this.entries.size >= MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(hash, { account, plan, expires, steps: new Map(), workerId: null });
    return idOf(hash);
  }

  record(code: string, step: unknown, now: number): EnrollmentPlan {
    const entry = this.entries.get(digest(code));
    if (!entry || (entry.workerId === null && entry.expires <= now)) throw new Error(INVALID);
    const parsed = StepReport.safeParse(step);
    if (!parsed.success) throw new Error('Unknown setup step.');
    const { id, status, detail, fix } = parsed.data;
    const kept: EnrollmentStep = { id, status };
    if (detail) kept.detail = detail;
    if (fix) kept.fix = fix;
    entry.steps.set(kept.id, kept);
    return entry.plan;
  }

  enrolled(hash: string, workerId: string): void {
    const entry = this.entries.get(hash);
    if (entry) entry.workerId = workerId;
  }

  read(id: string, account: string): EnrollmentProgressView | null {
    for (const [hash, entry] of this.entries) {
      if (idOf(hash) !== id || entry.account !== account) continue;
      return {
        id,
        expires: entry.expires,
        steps: ENROLLMENT_STEPS.flatMap((stepId) => entry.steps.get(stepId) ?? []),
        workerId: entry.workerId,
      };
    }
    return null;
  }
}
