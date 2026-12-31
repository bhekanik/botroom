import { z } from 'zod';
import { OperationId } from './chat.ts';

export const CALL_OPERATIONS = [
  'calls.active',
  'calls.read',
  'calls.start',
  'calls.ringing',
  'calls.answer',
  'calls.decline',
  'calls.unanswered',
  'calls.end',
  'account.calls.update',
  'bot.calls.list',
  'bot.calls.update',
  'bot.voice.update',
] as const;

export const CallTrigger = z.enum([
  'request_done',
  'request_needs_you',
  'bot_needs_you',
  'urgent',
  'schedule',
  'user_call',
]);
export type CallTriggerValue = z.infer<typeof CallTrigger>;

export const CallStatus = z.enum(['queued', 'ringing', 'answered', 'ended']);
export type CallStatusValue = z.infer<typeof CallStatus>;

export const CallEndReason = z.enum([
  'declined',
  'no_answer',
  'push_undelivered',
  'answered_elsewhere',
  'completed',
  'failed',
  'server_restart',
  'calls_off',
  'fuse',
]);
export type CallEndReasonValue = z.infer<typeof CallEndReason>;

export const CallTranscriptTurn = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  at: z.number().int(),
});
export type CallTranscriptTurnValue = z.infer<typeof CallTranscriptTurn>;

export const CallRecord = z.object({
  id: z.uuid(),
  botId: z.string().min(1),
  botName: z.string(),
  chatId: z.string().min(1),
  trigger: CallTrigger,
  target: z.string().min(1),
  status: CallStatus,
  endReason: CallEndReason.nullable(),
  answeredDevice: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.number().int(),
  ringingAt: z.number().int().nullable(),
  answeredAt: z.number().int().nullable(),
  endedAt: z.number().int().nullable(),
  engine: z.string().nullable().optional(),
  durationSec: z.number().int().nullable().optional(),
  turnCount: z.number().int().optional(),
  hasTranscript: z.boolean().optional(),
});
export type CallRecordValue = z.infer<typeof CallRecord>;

export const CallRead = z.object({
  call: CallRecord,
  transcript: z.array(CallTranscriptTurn).optional(),
});
export const CallActiveRead = z.object({ call: CallRecord.nullable() });

export const CallStart = z.strictObject({
  botId: z.string().min(1).max(160),
  chatId: z.string().min(1).max(160).optional(),
  deviceId: z.uuid().optional(),
});
export const CallStarted = z.object({ call: CallRecord });

export const CallDeviceInput = z.strictObject({
  deviceId: z.uuid().optional(),
});
export const CallAnswer = z.strictObject({
  deviceId: z.uuid(),
});
export const CallAnswered = z.object({
  outcome: z.enum(['accepted', 'already_answered', 'ended']),
  call: CallRecord,
});
export const CallUpdated = z.object({
  changed: z.boolean(),
  call: CallRecord,
});
export const CallEndInput = z.strictObject({
  reason: z.enum(['completed', 'failed']).optional(),
});

export const AccountCallsUpdate = z.strictObject({
  operationId: OperationId,
  on: z.boolean(),
});
export const AccountCallsUpdated = z.object({
  on: z.boolean(),
});

export const BotCallsUpdate = z.strictObject({
  operationId: OperationId,
  onNeedsYou: z.boolean(),
});
export const BotCallsUpdated = z.object({
  botId: z.string().min(1),
  onNeedsYou: z.boolean(),
});
export const BotCallsList = z.object({
  calls: z.array(CallRecord),
});
export const BotVoiceUpdate = z.strictObject({
  operationId: OperationId,
  voice: z.string().min(1).max(60).nullable(),
});
export const BotVoiceUpdated = z.object({
  botId: z.string().min(1),
  voice: z.string().nullable(),
});
