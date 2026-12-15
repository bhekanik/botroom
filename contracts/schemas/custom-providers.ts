import { z } from './schema.ts';
import type {
  CustomProvider as Provider,
  CustomProviders as Providers,
  CustomProviderTested as Tested,
} from '../generated/api-types.generated.ts';

const view = z.looseObject;
const Model = view({
  id: z.string().min(1),
  enabled: z.boolean(),
  manual: z.boolean(),
  contextWindow: z.number().nullable(),
  vision: z.boolean(),
});
const fields = {
  id: z.string().min(1),
  name: z.string(),
  filter: z.array(z.string()),
  fetched: z.number().nullable(),
  models: z.array(Model),
};
export const CustomProvider = z.union([
  view({
    ...fields,
    mine: z.literal(true),
    baseUrl: z.string(),
    reachVia: z.string().nullable(),
    keyless: z.boolean(),
    key: view({ last4: z.string(), readable: z.boolean(), updated: z.number() }).nullable(),
    householdCanUse: z.boolean().optional(),
  }),
  view({ ...fields, mine: z.literal(false), household: z.literal(true) }),
]);
export const CustomProviders = view({
  providers: z.array(CustomProvider),
  limit: z.number().int(),
  storage: z.boolean(),
});
export const CustomProviderTested = view({
  url: z.string(),
  count: z.number().int().nonnegative(),
  models: z.array(z.string()),
});

export function parseCustomProvider(input: unknown): Provider {
  const result = CustomProvider.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the provider.');
  return result.data;
}
export function parseCustomProviders(input: unknown): Providers {
  const result = CustomProviders.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read your providers.');
  return result.data;
}
export function parseCustomProviderTested(input: unknown): Tested {
  const result = CustomProviderTested.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the connection test.');
  return result.data;
}
