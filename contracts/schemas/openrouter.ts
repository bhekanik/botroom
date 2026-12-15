import { z } from './schema.ts';
import { UnknownSpendHold } from './spend-holds.ts';
import type { OpenRouterView as Settings } from '../generated/api-types.generated.ts';

const view = z.looseObject;
const Amount = z.number();
const PickerModel = view({
  id: z.string().min(1),
  provider: z.string(),
  name: z.string(),
  lab: z.string(),
  input: z.array(z.string()),
  payPerUse: z.boolean(),
  enabled: z.boolean(),
  hidden: z.boolean(),
  created: Amount,
  price: view({
    input: Amount.nullable(),
    output: Amount.nullable(),
    cacheRead: Amount.optional(),
  }),
  contextWindow: Amount.nullable(),
  tier: z.string().nullable(),
  family: z.string().nullable().optional(),
  intelligence: Amount.nullable().optional(),
  tokensPerSecond: Amount.nullable().optional(),
  speedSource: z.string().nullable().optional(),
  firstTokenSeconds: Amount.nullable().optional(),
});
const RankingKey = view({
  connected: z.boolean(),
  storage: z.boolean(),
  readable: z.boolean().optional(),
  last4: z.string().optional(),
});

export const OpenRouterView = view({
  connected: z.boolean(),
  storage: z.boolean(),
  readable: z.boolean().optional(),
  last4: z.string().optional(),
  updated: Amount.optional(),
  usingHouseholdKey: z.boolean(),
  householdCanUse: z.boolean().optional(),
  monthlyCapMicros: Amount.nullable(),
  spend: view({ amountMicros: Amount, reservedMicros: Amount, from: Amount, currency: z.string() }),
  unknownHolds: z.array(UnknownSpendHold).optional(),
  fetched: Amount.nullable(),
  modelsError: z.string().nullable(),
  models: view({
    ranking: z.string(),
    curated: z.array(PickerModel),
    others: z.array(PickerModel),
  }).nullable(),
  rankings: view({
    mode: z.string(),
    fetched: Amount.nullable(),
    revision: z.number().int().nonnegative(),
    key: RankingKey.optional(),
    models: Amount.optional(),
    error: z.string().nullable().optional(),
  }),
});

export function parseOpenRouter(input: unknown): Settings {
  const result = OpenRouterView.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the OpenRouter settings.');
  return result.data;
}
