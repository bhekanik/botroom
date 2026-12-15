import { z } from './schema.ts';
import type {
  BotRenamed as BotRenamedValue,
  AliasReleased as AliasReleasedValue,
  Mentions as MentionsValue,
  MentionsApplied as MentionsAppliedValue,
} from '../generated/api-types.generated.ts';

export const Audit = {
  auditId: z.number().int().nullable(),
  revision: z.number().int().nullable(),
};
export const NamedBot = z.object({
  id: z.string().min(1),
  name: z.string(),
  formerNames: z.array(z.string()),
});

export const Mention = z.object({
  kind: z.string(),
  id: z.string(),
  botId: z.string(),
  label: z.string(),
  editable: z.boolean(),
  reason: z.string().optional(),
  before: z.string(),
  after: z.string(),
  count: z.number().int(),
  lines: z.array(z.object({ before: z.string(), after: z.string() })),
});
export const Mentions = z.object({ mentions: z.array(Mention) });
export const BotRenamed = z.object({
  ...Audit,
  changed: z.boolean(),
  bot: NamedBot,
  formerName: z.string().nullable(),
  mentions: z.array(Mention),
});
export const AliasReleased = z.object({ ...Audit, bot: NamedBot });
export const MentionsApplied = z.object({
  applied: z.array(
    z.object({
      kind: z.string(),
      id: z.string(),
      botId: z.string(),
      auditId: z.number().int(),
      revision: z.number().int(),
    }),
  ),
  mentions: z.array(Mention),
});

export function parseBotRenamed(input: unknown): BotRenamedValue {
  const result = BotRenamed.safeParse(input);
  if (!result.success)
    throw new Error('Botroom did not confirm the rename. Refresh and try again.');
  return result.data;
}

export function parseAliasReleased(input: unknown): AliasReleasedValue {
  const result = AliasReleased.safeParse(input);
  if (!result.success)
    throw new Error('Botroom did not confirm the name release. Refresh and try again.');
  return result.data;
}

export function parseMentions(input: unknown): MentionsValue {
  const result = Mentions.safeParse(input);
  if (!result.success) throw new Error('The mentions did not load. Try again.');
  return result.data;
}

export function parseMentionsApplied(input: unknown): MentionsAppliedValue {
  const result = MentionsApplied.safeParse(input);
  if (!result.success)
    throw new Error('Botroom did not confirm the mention updates. Refresh and review again.');
  return result.data;
}
