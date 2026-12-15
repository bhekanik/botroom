import { z } from './schema.ts';
import type {
  AboutYou as View,
  AboutYouEntry as Entry,
  AboutYouExport as Export,
} from '../generated/api-types.generated.ts';

const ActionId = z.string().min(1).max(160);

export const AboutYouEntry = z.looseObject({
  id: z.string().min(1),
  text: z.string(),
  category: z.string(),
  sensitive: z.boolean(),
  pinned: z.boolean(),
  origin: z.string(),
  botId: z.string().nullable(),
  chatId: z.string().nullable(),
  entryId: z.string().nullable(),
  created: z.number(),
  confirmed: z.number(),
  revision: z.number().int(),
  removed: z.boolean(),
  forgotten: z.boolean(),
  quote: z.string().nullable(),
  earlier: z.array(z.looseObject({ text: z.string(), changedAt: z.number() })),
});
export const AboutYou = z.looseObject({
  enabled: z.boolean(),
  name: z.string().nullable(),
  categories: z.array(z.string()),
  sensitiveCategories: z.array(z.string()),
  limits: z.looseObject({
    text: z.number().int(),
    quote: z.number().int(),
    entries: z.number().int(),
  }),
  entries: z.array(AboutYouEntry),
});
export const AboutYouExport = z.object({ markdown: z.string() });

export const AboutYouAdd = z.strictObject({
  text: z.string(),
  category: z.string().optional(),
  actionId: ActionId.optional(),
});
export const AboutYouUpdate = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  text: z.string().optional(),
  category: z.string().optional(),
  pinned: z.boolean().optional(),
  actionId: ActionId.optional(),
});
export const AboutYouRevision = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
});
export const AboutYouSetting = z.strictObject({ enabled: z.boolean() });

export function parseAboutYou(input: unknown): View {
  const result = AboutYou.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load About you. Try again.');
  return result.data;
}
export function parseAboutYouEntry(input: unknown): Entry {
  const result = AboutYouEntry.safeParse(input);
  if (!result.success)
    throw new Error(
      'Couldn’t confirm what was saved about you. Reload About you before trying again.',
    );
  return result.data;
}
export function parseAboutYouExport(input: unknown): Export {
  const result = AboutYouExport.safeParse(input);
  if (!result.success) throw new Error('Couldn’t prepare your About you download. Try again.');
  return result.data;
}
