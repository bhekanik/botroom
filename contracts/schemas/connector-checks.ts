import { z } from './schema.ts';
import type {
  ConnectorDismissed as Dismissed,
  ConnectorRechecked as Checked,
} from '../generated/api-types.generated.ts';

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

export const ConnectorDismissed = z.object({
  workerId: z.string().min(1),
  email: z.email(),
  dismissed: z.number().int().min(1),
});

export function parseConnectorDismissed(input: unknown): Dismissed {
  const result = ConnectorDismissed.safeParse(input);
  if (!result.success)
    throw new Error('Could not confirm the dismissal. Reload its status before trying again.');
  return result.data;
}
