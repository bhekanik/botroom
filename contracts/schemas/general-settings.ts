import { z } from './schema.ts';
import type {
  TimezoneSaved as TimezoneValue,
  ViewSettings as ViewValue,
} from '../generated/api-types.generated.ts';

const Revision = z.number().int().nonnegative().safe();

export const TimezoneSaved = z.looseObject({
  timezone: z.string(),
  setting: z.literal('timezone'),
  before: z.string().nullable(),
  after: z.string(),
  revision: Revision,
  auditId: Revision,
});

export const ViewSettings = z.looseObject({ nerdView: z.boolean() });

export function parseTimezoneSaved(input: unknown): TimezoneValue {
  const result = TimezoneSaved.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your timezone change. Try again.');
  return result.data;
}

export function parseViewSettings(input: unknown): ViewValue {
  const result = ViewSettings.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your Nerd view change. Try again.');
  return result.data;
}
