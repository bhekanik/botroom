import { z } from './schema.ts';
import type { ConstraintDecided as Decided } from '../generated/api-types.generated.ts';

export const ConstraintDecision = z.strictObject({ chatId: z.string().min(1), keep: z.boolean() });
export const ConstraintDecided = z.looseObject({
  id: z.string(),
  status: z.enum(['active', 'rejected']),
  kept: z.boolean(),
});

export function parseConstraintDecided(input: unknown): Decided {
  const result = ConstraintDecided.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm the rule decision. Reload the conversation before trying again.',
    );
  return result.data;
}
