import { z } from './schema.ts';

export const UnknownSpendHold = z.object({
  id: z.string(),
  amountMicros: z.number(),
  resource: z.string(),
  at: z.number(),
  reason: z.string(),
  source: z.string().optional(),
});
