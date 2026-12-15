import { z } from './schema.ts';
import type { ConnectorRechecked as Checked } from '../generated/api-types.generated.ts';

export const ConnectorRechecked = z.object({
  workerId: z.string().min(1),
  email: z.email(),
  service: z.enum(['drive', 'calendar', 'sheets']),
  code: z.string().min(1),
  checked: z.number().int(),
});

export function parseConnectorRechecked(input: unknown): Checked {
  const result = ConnectorRechecked.safeParse(input);
  if (!result.success)
    throw new Error(
      'Could not confirm the connector check. Reload its status before checking again.',
    );
  return result.data;
}
