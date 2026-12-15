import { z } from './schema.ts';
import type { Connection as ConnectionValue } from '../generated/api-types.generated.ts';

export const Connection = z.looseObject({
  effectiveMode: z.string(),
  origin: z.string(),
  origins: z.array(z.string()),
  workerOrigin: z.string(),
  context: z.string(),
});

export function parseConnection(input: unknown): ConnectionValue {
  const result = Connection.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load Connection settings. Try again.');
  return result.data;
}
