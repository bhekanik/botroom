import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import { MessageTarget } from './message-target.ts';
import type {
  MessageInteractionsView as MessageInteractionsOutput,
  ReactionReceipt as ReactionReceiptOutput,
} from '../generated/api-types.generated.ts';

const Revision = z.number().int().nonnegative().safe();
export const ReactionEmoji = z.string().min(1).max(32);
export const ReactionSet = z.strictObject({
  operationId: OperationId,
  target: MessageTarget,
  emoji: ReactionEmoji.nullable(),
  expectedRevision: Revision,
});
export type ReactionSetValue = z.infer<typeof ReactionSet>;

export const ReactionSummary = z.object({
  emoji: ReactionEmoji,
  count: z.number().int().positive().safe(),
  mine: z.boolean(),
});
export const MessageReactions = z.object({
  target: MessageTarget,
  revision: Revision,
  reactions: z.array(ReactionSummary),
});
export type MessageReactionsValue = z.infer<typeof MessageReactions>;

export const ReactionReceipt = z.object({
  operationId: OperationId,
  acceptedRevision: Revision,
  message: MessageReactions,
});
export type ReactionReceiptValue = z.infer<typeof ReactionReceipt>;

export const MessageInteractionsRead = z.strictObject({
  targets: z.array(MessageTarget).min(1).max(100),
});
export const MessageInteractionsView = z.object({ messages: z.array(MessageReactions).max(100) });

export function parseMessageInteractions(input: unknown): MessageInteractionsOutput {
  return MessageInteractionsView.parse(input);
}
export function parseReactionReceipt(input: unknown): ReactionReceiptOutput {
  return ReactionReceipt.parse(input);
}
