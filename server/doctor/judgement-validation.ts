import { sensitive } from '../trust/index.ts';
import { safeExcerpt } from '../models/index.ts';
import type { ChatRow, RunRow } from '../store/index.ts';
import type { DoctorCaseRow, DoctorFailure } from './doctor.ts';
export const REASON_CHARS = 140;
export const DECISIONS = ['rerun', 'done', 'unfinished'] as const;
export type JudgeDecision = (typeof DECISIONS)[number];
export type JudgeEligible = {
  chat: ChatRow;
  run: RunRow;
  asker: string;
  existing: DoctorCaseRow | null;
};
export type JudgeCandidate = JudgeEligible & { chatId: string; runId: string };
export type JudgeItem = JudgeCandidate & {
  message: string;
  entryId: number;
  failure: DoctorFailure;
  ref: string;
  canRerun: boolean;
};
export type Judgement = { item: JudgeItem; decision: JudgeDecision; reason: string };
export class JudgeFailure extends Error {}
const plain = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value: object, keys: string[]) => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
};

export function validateJudgements(raw: unknown, batch: JudgeItem[]): Judgement[] {
  if (typeof raw !== 'string' || sensitive(raw) || safeExcerpt(raw) === null)
    throw new JudgeFailure('Invalid judgement response.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    throw new JudgeFailure('Invalid judgement response.');
  }
  if (
    !plain(parsed) ||
    !exactKeys(parsed, ['judgements']) ||
    !Array.isArray(parsed.judgements) ||
    parsed.judgements.length > batch.length
  )
    throw new JudgeFailure('Invalid judgement fields.');
  const byRef = new Map(batch.map((item) => [item.ref, item])),
    seen = new Set<string>(),
    out: Judgement[] = [];
  for (const entry of parsed.judgements) {
    if (
      !plain(entry) ||
      !exactKeys(entry, ['ref', 'decision', 'reason']) ||
      typeof entry.ref !== 'string' ||
      typeof entry.decision !== 'string' ||
      typeof entry.reason !== 'string'
    )
      throw new JudgeFailure('Invalid judgement entry.');
    const item = byRef.get(entry.ref),
      reason = entry.reason.replace(/\s+/g, ' ').trim();
    if (
      !item ||
      seen.has(entry.ref) ||
      !(DECISIONS as readonly string[]).includes(entry.decision) ||
      !reason ||
      reason.length > REASON_CHARS ||
      sensitive(reason)
    )
      throw new JudgeFailure('Invalid judgement entry.');
    if (entry.decision === 'rerun' && !item.canRerun)
      throw new JudgeFailure('Rerun is not allowed here.');
    seen.add(entry.ref);
    out.push({ item, decision: entry.decision as JudgeDecision, reason });
  }
  return out;
}
