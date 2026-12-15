import { z } from './schema.ts';
import type {
  MessageTarget as MessageTargetOutput,
  MessageQuote as MessageQuoteOutput,
} from '../generated/api-types.generated.ts';

export const MessageTarget = z.strictObject({
  entryId: z.string().min(1).max(800),
  messageIndex: z.number().int().nonnegative().safe(),
});
export type MessageTargetValue = z.infer<typeof MessageTarget>;

export const MessageQuote = z.object({
  target: MessageTarget,
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1).max(32_000),
});
export type MessageQuoteValue = z.infer<typeof MessageQuote>;

export function parseMessageTarget(input: unknown): MessageTargetOutput {
  return MessageTarget.parse(input);
}
export function parseMessageQuote(input: unknown): MessageQuoteOutput {
  return MessageQuote.parse(input);
}
