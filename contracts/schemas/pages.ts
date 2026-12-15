import { z } from './schema.ts';
import type {
  PageList as List,
  PageOne as One,
  PageSettings as Settings,
} from '../generated/api-types.generated.ts';

export const PageRecord = z.looseObject({
  id: z.string().min(1),
  botId: z.string().min(1),
  botName: z.string(),
  chatId: z.string(),
  title: z.string(),
  visibility: z.string(),
  version: z.number().int().positive(),
  keep: z.boolean(),
  expiresAt: z.number().int().nullable(),
  created: z.number().int(),
  updated: z.number().int(),
  removed: z.number().int().nullable(),
  removedReason: z.string().nullable(),
  link: z.string(),
  fromCall: z.string().nullable(),
  scriptsOff: z.boolean(),
});
export const PageList = z.looseObject({
  pages: z.array(PageRecord),
  expiryDays: z.number().int(),
  networkAllowed: z.boolean(),
  pagesHost: z.string().nullable(),
});
export const PageOne = z.object({ page: PageRecord });
export const PageSettings = z.looseObject({ expiryDays: z.number().int() });

export function parsePageList(input: unknown): List {
  const result = PageList.safeParse(input);
  if (!result.success) throw new Error('Pages did not load. Try again.');
  return result.data;
}
export function parsePageOne(input: unknown): One {
  const result = PageOne.safeParse(input);
  if (!result.success)
    throw new Error('Botroom did not confirm the page change. Check the page and try again.');
  return result.data;
}
export function parsePageSettings(input: unknown): Settings {
  const result = PageSettings.safeParse(input);
  if (!result.success)
    throw new Error('Botroom did not confirm the page expiry setting. Try again.');
  return result.data;
}
