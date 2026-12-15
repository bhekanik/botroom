import { z } from './schema.ts';

export const BotFace = z.object({
  v: z.number().int().positive(),
  body: z.string(),
  color: z.string(),
  eyes: z.string(),
  eyeScale: z.number(),
});
export const BotActivity = z.object({
  state: z.string(),
  chatId: z.string().nullable().optional(),
  label: z.string(),
  since: z.string().nullable().optional(),
  needsYou: z.number().int().nonnegative(),
  with: z.string().nullable().optional(),
  target: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
});
