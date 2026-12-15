import { z } from './schema.ts';
import type { HomeAssistant as HomeAssistantValue } from '../generated/api-types.generated.ts';

export const HomeAssistant = z.looseObject({
  storage: z.boolean(),
  connected: z.boolean(),
  url: z.string().nullable(),
  host: z.string().nullable(),
  readable: z.boolean().nullable(),
  last4: z.string().nullable(),
  setup: z.looseObject({ docsUrl: z.string(), steps: z.array(z.string()) }),
});

export function parseHomeAssistant(input: unknown): HomeAssistantValue {
  const result = HomeAssistant.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your Home Assistant settings. Try again.');
  return result.data;
}
