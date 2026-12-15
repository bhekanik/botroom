import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import { MessageTarget, MessageQuote } from './message-target.ts';
import { ReactionEmoji, ReactionSummary } from './message-interactions.ts';

export const GroupMessageTarget = MessageTarget.extend({ messageIndex: z.literal(0) });
export type GroupMessageTargetValue = z.infer<typeof GroupMessageTarget>;
export const GroupMessageQuote = MessageQuote.extend({
  target: GroupMessageTarget,
  authorName: z.string().nullable().optional(),
});
export type GroupMessageQuoteValue = z.infer<typeof GroupMessageQuote>;
export const GroupPostReceipt = z.object({
  id: z.number().int().positive().safe(),
  addressed: z.array(z.string().min(1)).max(32),
});
export const GroupReactionSet = z.strictObject({
  operationId: OperationId,
  target: GroupMessageTarget,
  emoji: ReactionEmoji.nullable(),
  expectedRevision: z.number().int().nonnegative().safe(),
});
export const GroupMessageReactions = z.object({
  target: GroupMessageTarget,
  revision: z.number().int().nonnegative().safe(),
  reactions: z.array(ReactionSummary),
});
export const GroupMessageInteractionsRead = z.strictObject({
  targets: z.array(GroupMessageTarget).min(1).max(100),
});
export const GroupMessageInteractionsView = z.object({
  messages: z.array(GroupMessageReactions).max(100),
});
export const GroupReactionReceipt = z.object({
  operationId: OperationId,
  acceptedRevision: z.number().int().nonnegative().safe(),
  message: GroupMessageReactions,
});

export const GroupWindowMessage = z.object({
  id: z.string().min(1),
  kind: z.enum(['person', 'bot', 'system']),
  at: z.number().int().nonnegative().safe(),
  author: z.string(),
  text: z.string(),
  toBot: z.boolean(),
});
export const GroupWindowView = z.object({
  runId: z.string().min(1),
  botId: z.string().min(1),
  botName: z.string(),
  askedBy: z.string().nullable(),
  total: z.number().int().nonnegative().safe(),
  shown: z.array(GroupWindowMessage),
  leftOut: z.array(GroupWindowMessage),
  leftOutCount: z.number().int().nonnegative().safe(),
  memory: z.object({
    allowed: z.array(z.object({ id: z.string().min(1), title: z.string() })),
    withheld: z.array(z.string()),
  }),
});

export function parseGroupWindow(input: unknown): z.infer<typeof GroupWindowView> {
  return GroupWindowView.parse(input);
}
export function parseGroupMessageInteractions(
  input: unknown,
): z.infer<typeof GroupMessageInteractionsView> {
  return GroupMessageInteractionsView.parse(input);
}
export function parseGroupReactionReceipt(input: unknown): z.infer<typeof GroupReactionReceipt> {
  return GroupReactionReceipt.parse(input);
}
