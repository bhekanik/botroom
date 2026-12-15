import { DAY_MS } from './grant-expiry.ts';

export const GOAL_END_DAYS = Object.freeze([7, 10, 14, 30]);
export const GOAL_SPEND_MICROS = Object.freeze([2_000_000, 5_000_000, 10_000_000, 20_000_000]);
export const GOAL_DEFAULT = Object.freeze({ endsInDays: 7, spendLimitMicros: 5_000_000 });

export type GoalSubject = { workItemId: string; title: string; doneWhen: string };
export type GoalTerms = GoalSubject & {
  endsInDays: number;
  spendLimitMicros: number;
  endsAt?: number;
};
export type GoalChoice = { endsInDays?: unknown; spendLimitMicros?: unknown };
export type GoalLive = {
  state: 'working' | 'limit' | 'ended';
  spentMicros: number;
  spendLimitMicros: number;
  endsAt: number;
  endReason: string | null;
};

export function goalSubject(input: unknown): GoalSubject {
  const goal = input as Partial<GoalSubject> | null;
  if (
    !goal ||
    typeof goal.workItemId !== 'string' ||
    !goal.workItemId ||
    typeof goal.title !== 'string' ||
    typeof goal.doneWhen !== 'string'
  )
    throw new Error('A goal names its work item, title and done-when.');
  return {
    workItemId: goal.workItemId,
    title: goal.title.slice(0, 200),
    doneWhen: goal.doneWhen.slice(0, 500),
  };
}

export function goalTerms(
  goal: GoalTerms,
  choice: GoalChoice | undefined,
  now: number,
): GoalTerms & { endsAt: number } {
  const endsInDays = choice?.endsInDays ?? goal.endsInDays;
  const spendLimitMicros = choice?.spendLimitMicros ?? goal.spendLimitMicros;
  if (typeof endsInDays !== 'number' || !GOAL_END_DAYS.includes(endsInDays))
    throw new Error(`Choose an end the card offers: ${GOAL_END_DAYS.join(', ')} days.`);
  if (typeof spendLimitMicros !== 'number' || !GOAL_SPEND_MICROS.includes(spendLimitMicros))
    throw new Error('Choose a spend limit the card offers.');
  return { ...goal, endsInDays, spendLimitMicros, endsAt: now + endsInDays * DAY_MS };
}
