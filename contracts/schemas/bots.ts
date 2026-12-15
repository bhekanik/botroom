import { z } from './schema.ts';
import { Audit } from './bot-names.ts';
import { OperationId } from './chat.ts';
import { BotActivity, BotFace } from './bot-view.ts';
import type {
  BotDetail as Detail,
  FaceReceipt as Face,
  BotDeleted as Deleted,
  BotShared as Shared,
  ConversationCleared as Cleared,
} from '../generated/api-types.generated.ts';
export {
  Audit,
  NamedBot,
  Mention,
  BotRenamed,
  AliasReleased,
  Mentions,
  MentionsApplied,
} from './bot-names.ts';

export const FaceInput = z.strictObject({
  v: z.number(),
  body: z.string(),
  color: z.string(),
  eyes: z.string(),
  eyeScale: z.number().optional(),
});

export const BotListItem = z.object({
  id: z.string().min(1),
  name: z.string(),
  face: BotFace,
  faceCustom: z.boolean(),
  owned: z.boolean(),
  provider: z.string(),
  model: z.string(),
  created: z.string(),
  activity: BotActivity.optional(),
});
export const BotDetail = BotListItem.extend({
  instructions: z.string().nullable(),
  formerNames: z.array(z.string()),
});
export const BotList = z.object({ bots: z.array(BotListItem) });

export const BotCreate = z.strictObject({
  name: z.string(),
  instructions: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  face: FaceInput.optional(),
  templateId: z.string().max(80).optional(),
  focusOptions: z.array(z.string().min(1).max(200)).optional(),
  greet: z.boolean().optional(),
  firstRun: z.boolean().optional(),
});

export const BotSuggest = z.strictObject({
  name: z.string().max(120),
});

export const BotConnectionSuggestionSchema = z.object({
  id: z.string(),
  tool: z.string(),
  benefit: z.string(),
  how: z.string(),
});

export const BotSuggestion = z.object({
  kind: z.enum(['template', 'domain', 'vague']),
  source: z.enum(['library', 'domain', 'model', 'fallback']),
  confidence: z.enum(['high', 'medium', 'low']),
  templateId: z.string().nullable(),
  roleSummary: z.string(),
  tagline: z.string(),
  suggestedFace: BotFace.nullable(),
  focusOptions: z.array(z.string()),
  defaultFocuses: z.array(z.string()),
  instructions: z.string(),
  recommendedConnections: z.array(BotConnectionSuggestionSchema),
});

export const BotRename = z.strictObject({
  name: z.string(),
  expectedRevision: z.number().int().nonnegative().optional(),
});
export const AliasRelease = z.strictObject({
  name: z.string(),
  expectedRevision: z.number().int().nonnegative().optional(),
});
export const MentionsQuery = z.strictObject({ name: z.string().min(1) });
export const MentionsApply = z.strictObject({
  formerName: z.string(),
  items: z.array(z.strictObject({ kind: z.string(), id: z.string(), before: z.string() })).max(100),
});

export const FaceSet = z.strictObject({ face: FaceInput.nullable() });
export const FaceReceipt = z.object({ face: BotFace, faceCustom: z.boolean(), ...Audit });

export const BotDelete = z.strictObject({ confirmName: z.string() });
export const BotDeleted = z.looseObject({
  botId: z.string(),
  name: z.string(),
  chats: z.number().int(),
  computers: z.looseObject({}),
});

export const ConversationClear = z.strictObject({ operationId: OperationId });
export const ConversationCleared = z.object({
  botId: z.string(),
  chatId: z.string().nullable(),
  runs: z.number().int().nonnegative(),
  chats: z.number().int().nonnegative(),
  attachments: z.number().int().nonnegative(),
  replayed: z.boolean(),
});

export const BotShare = z.strictObject({
  person: z.string().min(1),
  shared: z.boolean(),
  operationId: OperationId,
});
export const BotShared = z.object({
  subject: z.literal('bot'),
  id: z.string().min(1),
  person: z.string(),
  shared: z.boolean(),
  changed: z.boolean(),
});

export function parseBotDetail(input: unknown): Detail {
  const result = BotDetail.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the new bot. Refresh before trying again.');
  return result.data;
}
export function parseFaceReceipt(input: unknown): Face {
  const result = FaceReceipt.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the face change.');
  return result.data;
}
export function parseBotDeleted(input: unknown): Deleted {
  const result = BotDeleted.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the deletion. Refresh before trying again.');
  return result.data;
}
export function parseConversationCleared(input: unknown): Cleared {
  const result = ConversationCleared.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the conversation was cleared. Refresh before trying again.');
  return result.data;
}
export function parseBotShared(input: unknown): Shared {
  const result = BotShared.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the sharing change.');
  return result.data;
}
export function parseBotSuggestion(input: unknown) {
  const result = BotSuggestion.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the bot suggestion.');
  return result.data;
}
