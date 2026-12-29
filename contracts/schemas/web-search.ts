import { z } from './schema.ts';
import { UnknownSpendHold } from './spend-holds.ts';
import type { WebSearch as WebSearchValue } from '../generated/api-types.generated.ts';

export const WebSearch = z.looseObject({
  treg: z
    .strictObject({
      connected: z.boolean(),
      enabled: z.boolean(),
      readable: z.boolean().nullable(),
      last4: z.string().nullable(),
    })
    .optional(),
  provider: z.string(),
  label: z.string(),
  price: z.string(),
  storage: z.boolean(),
  allowed: z.boolean(),
  connected: z.boolean(),
  usingHouseholdKey: z.boolean(),
  readable: z.boolean().nullable(),
  last4: z.string().nullable(),
  householdCanUse: z.boolean().optional(),
  setup: z.looseObject({
    keysUrl: z.string(),
    linkLabel: z.string(),
    steps: z.array(z.string()),
    cost: z.string(),
  }),
  budget: z.looseObject({
    capMicros: z.number().nullable(),
    spentMicros: z.number(),
    state: z.string(),
  }),
  unknownHolds: z.array(UnknownSpendHold).optional(),
});

export function parseWebSearch(input: unknown): WebSearchValue {
  const result = WebSearch.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your web search settings. Try again.');
  return result.data;
}
