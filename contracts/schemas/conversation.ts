import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import { NativeId } from './operations.ts';
import type { DeskEnvelope } from '../generated/api-types.generated.ts';

export const DeskOpen = z.strictObject({
  botId: z.string().min(1),
  operationId: OperationId.optional(),
});
export const DeskReceipt = z.object({ chatId: z.string().min(1), botId: z.string().min(1) });

export function parseDeskReceipt(input: unknown): DeskEnvelope['data'] {
  const result = DeskReceipt.safeParse(input);
  if (!result.success) throw new Error('Could not open this conversation. Try again.');
  return result.data;
}

export const TranscriptView = z.enum(['default', 'all']);
export const TranscriptPage = z.looseObject({
  entries: z.array(z.looseObject({ id: NativeId })),
  window: z.looseObject({
    start: z.number().int(),
    total: z.number().int(),
    firstId: NativeId.nullable(),
    lastId: NativeId.nullable(),
    hasEarlier: z.boolean(),
    hasLater: z.boolean(),
  }),
  receipts: z.array(z.unknown()).optional(),
  docs: z.unknown().optional(),
});

export const AttachmentReceipt = z.looseObject({
  attachmentId: z.uuid(),
  resourceId: z.string().min(1),
  chatId: z.string().min(1),
  name: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  status: z.string(),
  expires: z.number(),
  truncated: z.boolean().optional(),
});
export function parseAttachmentReceipt(
  input: unknown,
): import('../generated/api-types.generated.ts').AttachmentEnvelope['data'] {
  const result = AttachmentReceipt.safeParse(input);
  if (!result.success) throw new Error('Could not confirm this file. Try again before sending.');
  return result.data;
}
export const ConversationRequestDismissed = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  dismissed: z.boolean(),
});
export function parseConversationRequestDismissed(
  input: unknown,
): import('../generated/api-types.generated.ts').ConversationRequestDismissedEnvelope['data'] {
  const result = ConversationRequestDismissed.safeParse(input);
  if (!result.success) throw new Error('Could not dismiss this request. Try again.');
  return result.data;
}
export const ResourceId = z.string().regex(/^(attachment|artifact):[A-Za-z0-9_.-]{1,120}$/);

export const DESK_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
