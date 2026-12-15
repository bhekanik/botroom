import { z } from './schema.ts';
import type {
  ModelSettingSaved as SettingSaved,
  BackgroundModelSaved as BackgroundSaved,
  BackgroundModelUndone as BackgroundUndone,
  ModelFallbackSaved as FallbackSaved,
  HouseholdShared as Shared,
} from '../generated/api-types.generated.ts';

const Revision = z.number().int().nonnegative();
export const ModelSettingSaved = z.looseObject({ revision: z.number().int().positive() });
export const BackgroundModelSaved = z.looseObject({ revision: z.number().int().positive() });
export const BackgroundModelUndone = z.looseObject({ ok: z.literal(true) });
const Model = z.looseObject({
  provider: z.string(),
  model: z.string(),
  name: z.string(),
  payPerUse: z.boolean(),
  available: z.boolean(),
});
export const ModelFallbackSaved = z.looseObject({
  models: z.array(Model),
  revision: Revision,
  limit: z.number().int().positive(),
  maxAttempts: z.number().int().positive(),
  maxTries: z.number().int().positive(),
  sameModel: z.looseObject({ enabled: z.boolean(), revision: Revision }),
  auditId: z.number().int().positive(),
});
export const HouseholdShared = z.looseObject({ service: z.string(), enabled: z.boolean() });

export function parseModelSettingSaved(input: unknown): SettingSaved {
  const result = ModelSettingSaved.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your model change.');
  return result.data;
}
export function parseBackgroundModelSaved(input: unknown): BackgroundSaved {
  const result = BackgroundModelSaved.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your background model change.');
  return result.data;
}
export function parseBackgroundModelUndone(input: unknown): BackgroundUndone {
  const result = BackgroundModelUndone.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm Undo for your background model.');
  return result.data;
}
export function parseModelFallbackSaved(input: unknown): FallbackSaved {
  const result = ModelFallbackSaved.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your fallback settings.');
  return result.data;
}
export function parseHouseholdShared(input: unknown): Shared {
  const result = HouseholdShared.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm household sharing.');
  return result.data;
}
