import { z } from 'zod';
import { MessageTarget } from './message-target.ts';

export const SUBMIT_MESSAGE_LIMITS = Object.freeze({
  messageCharacters: 32_000,
  attachmentCount: 4,
} as const);

export const OperationId = z.uuid().toLowerCase();
export const SubmitMessage = z.strictObject({
  operationId: OperationId,
  text: z
    .string()
    .min(1)
    .max(SUBMIT_MESSAGE_LIMITS.messageCharacters)
    .regex(/\S/, 'Enter a message.'),
  attachmentIds: z
    .array(z.uuid())
    .max(SUBMIT_MESSAGE_LIMITS.attachmentCount)
    .refine((ids) => new Set(ids).size === ids.length, 'Choose distinct attachments.')
    .meta({ uniqueItems: true })
    .default([]),
  replyTo: MessageTarget.optional(),
});
export type SubmitMessageInput = z.input<typeof SubmitMessage>;

export function messageSchema(): z.core.JSONSchema.JSONSchema {
  return z.toJSONSchema(SubmitMessage, { io: 'input', unrepresentable: 'throw' });
}
