import { z } from './schema.ts';
import type {
  AttentionSaved as Saved,
  ReadThroughReceipt as ReadThrough,
  PushKeyRead as KeyRead,
  PushSubscribed as Subscribed,
  PushTested as Tested,
} from '../generated/api-types.generated.ts';

const Context = z.string().min(1);
const EventId = z.number().int().positive().safe();

export const AttentionEvent = z.object({
  eventId: z.number().int(),
  chatId: z.string(),
  messageKey: z.string(),
  kind: z.string(),
  at: z.number().nullable(),
});
export const AttentionChat = z.object({
  chatId: z.string(),
  botId: z.string(),
  unread: z.number().int(),
  replies: z.number().int(),
  failures: z.number().int(),
  pending: z.number().int(),
  actionable: z.number().int(),
});
export const AttentionItem = z.object({
  chatId: z.string(),
  kind: z.enum(['input', 'failure', 'result', 'escalation']),
  target: z.string(),
  eventId: z.number().int().optional(),
  messageKey: z.string().optional(),
  at: z.number().nullable(),
  crossing: z.string().optional(),
  body: z.string().nullable().optional(),
  priority: z.enum(['urgent', 'normal', 'passive']).optional(),
  groupId: z.string().optional(),
  reply: z.string().optional(),
});
export const AttentionRead = z.object({
  context: Context,
  chats: z.array(AttentionChat),
  items: z.array(AttentionItem),
  unread: z.array(AttentionEvent),
  received: z.array(AttentionEvent),
});

export const AttentionQuery = z.strictObject({
  chat: z.string().min(1).optional(),
  window: z.string().min(1).optional(),
});

export const AttentionReceiptInput = z.strictObject({
  chatId: z.string().min(1),
  context: Context,
  eventIds: z.array(EventId).min(1).max(100),
});
const GroupReadMark = z.strictObject({
  groupId: z.string().min(1),
  through: z.number().int().nonnegative().safe(),
  replyAt: z.number().int().nonnegative().safe(),
});
export const AttentionReadThroughInput = z.strictObject({
  through: EventId,
  context: Context,
  chatId: z.string().min(1).optional(),
  groups: z.array(GroupReadMark).max(500).optional(),
});
export const AttentionSeenInput = z.strictObject({
  chatId: z.string().min(1),
  runId: z.string().min(1),
  context: Context,
});
export const AttentionPresentInput = z.strictObject({
  chatId: z.string().min(1).nullable(),
  viewId: z.string().min(1).max(64),
  context: Context,
});
export const AttentionSaved = z.object({ saved: z.boolean() });
export const ReadThroughReceipt = z.object({
  saved: z.literal(true),
  marked: z.number().int().nonnegative(),
});

const PushKey = z.string().min(1).max(256);
export const PushKeyRead = z.object({ publicKey: z.string().min(1) });
export const PushSubscribe = z.strictObject({
  endpoint: z.string().min(1).max(2048),
  keys: z.strictObject({ p256dh: PushKey, auth: PushKey }),
  renew: z.literal(true).optional(),
  previousEndpoint: z.string().min(1).max(2048).optional(),
});
export const PushUnsubscribe = z.strictObject({ endpoint: z.string().min(1).max(2048) });
export const PushTest = z.strictObject({ endpoint: z.string().min(1).max(2048) });
export const PushSubscribed = z.object({ subscribed: z.boolean() });
export const PushTested = z.object({ delivered: z.boolean() });

export function parseAttentionSaved(input: unknown): Saved {
  const result = AttentionSaved.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the attention receipt. Refresh before trying again.');
  return result.data;
}
export function parseReadThroughReceipt(input: unknown): ReadThrough {
  const result = ReadThroughReceipt.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm what was marked as read. Refresh before trying again.');
  return result.data;
}
export function parsePushKeyRead(input: unknown): KeyRead {
  const result = PushKeyRead.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load notification setup. Try again.');
  return result.data;
}
export function parsePushSubscribed(input: unknown): Subscribed {
  const result = PushSubscribed.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the notification setting. Try again.');
  return result.data;
}
export function parsePushTested(input: unknown): Tested {
  const result = PushTested.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the test notification. Try again.');
  return result.data;
}
