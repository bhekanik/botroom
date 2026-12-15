import { z } from 'zod';

export const OUTBOUND_PHONE_OPERATIONS = [
  'phone.settings.read',
  'phone.settings.update',
  'phone.key.set',
  'phone.key.remove',
  'phone.agentphone.signup',
  'phone.agentphone.verify',
  'phone.numbers.list',
  'phone.calls.list',
  'phone.calls.refresh',
  'phone.calls.control',
] as const;

export const OutboundPhoneProviderId = z.enum(['agentphone', 'vapi', 'twilio']);
export type OutboundPhoneProviderIdValue = z.infer<typeof OutboundPhoneProviderId>;

export const OutboundPhoneCapabilities = z.object({
  liveListen: z.boolean(),
  liveTakeover: z.boolean(),
  liveSteer: z.boolean(),
  ukCallerId: z.boolean(),
});
export type OutboundPhoneCapabilitiesValue = z.infer<typeof OutboundPhoneCapabilities>;

export const OutboundPhoneNumber = z.object({
  id: z.string().min(1),
  number: z.string().min(1),
  label: z.string().nullable(),
  provider: z.string().nullable(),
});
export type OutboundPhoneNumberValue = z.infer<typeof OutboundPhoneNumber>;

export const OutboundPhoneNumberList = z.object({
  numbers: z.array(OutboundPhoneNumber),
});

export const OutboundPhoneSettings = z.object({
  provider: OutboundPhoneProviderId,
  connected: z.boolean(),
  readable: z.boolean(),
  keyLast4: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  phoneNumberId: z.string().nullable(),
  agentId: z.string().nullable(),
  voiceId: z.string().nullable(),
  transferNumber: z.string().nullable(),
  disclosurePrefix: z.string(),
  capabilities: OutboundPhoneCapabilities,
});
export type OutboundPhoneSettingsValue = z.infer<typeof OutboundPhoneSettings>;

export const OutboundPhoneSettingsUpdate = z.strictObject({
  provider: OutboundPhoneProviderId.optional(),
  transferNumber: z.string().trim().max(32).nullable().optional(),
  disclosurePrefix: z.string().trim().max(240).optional(),
  phoneNumber: z.string().trim().max(32).nullable().optional(),
  phoneNumberId: z.string().trim().max(120).nullable().optional(),
  agentId: z.string().trim().max(120).nullable().optional(),
  voiceId: z.string().trim().max(120).nullable().optional(),
});

export const OutboundPhoneKeySet = z.strictObject({
  provider: OutboundPhoneProviderId.optional(),
  apiKey: z.string().trim().min(8).max(400),
});

export const OutboundPhoneKeyRemove = z.strictObject({
  provider: OutboundPhoneProviderId.optional(),
});

export const AgentPhoneSignUpInput = z.strictObject({
  email: z.string().trim().email().max(200),
  agentName: z.string().trim().min(1).max(60).optional(),
});

export const AgentPhoneSignUpReceipt = z.object({
  verificationId: z.string().min(1),
  email: z.string().min(1),
  expiresAt: z.string().nullable(),
  message: z.string(),
});

export const AgentPhoneVerifyInput = z.strictObject({
  verificationId: z.string().trim().min(1).max(160),
  otpCode: z
    .string()
    .trim()
    .regex(/^\d{4,10}$/),
});

export const OutboundCallStatus = z.enum(['dialing', 'in_progress', 'completed', 'failed']);
export type OutboundCallStatusValue = z.infer<typeof OutboundCallStatus>;

export const OutboundCallTurn = z.object({
  speaker: z.string(),
  text: z.string(),
  timestamp: z.string().nullable(),
});
export type OutboundCallTurnValue = z.infer<typeof OutboundCallTurn>;

export const OutboundCallRecord = z.object({
  id: z.uuid(),
  botId: z.string().min(1),
  botName: z.string(),
  chatId: z.string().min(1),
  provider: OutboundPhoneProviderId,
  providerCallId: z.string().nullable(),
  toNumber: z.string().min(1),
  fromNumber: z.string().nullable(),
  calleeName: z.string(),
  goal: z.string(),
  canCommit: z.boolean(),
  status: OutboundCallStatus,
  durationSec: z.number().int().min(0),
  transcript: z.array(OutboundCallTurn),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  listenReady: z.boolean(),
  takeoverReady: z.boolean(),
  steerReady: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  completedAt: z.number().int().nullable(),
});
export type OutboundCallRecordValue = z.infer<typeof OutboundCallRecord>;

export const OutboundCallList = z.object({
  calls: z.array(OutboundCallRecord),
});

export const OutboundCallRefresh = z.strictObject({});

export const OutboundCallControl = z.strictObject({
  action: z.enum(['hangup', 'transfer', 'steer']),
  message: z.string().trim().min(1).max(500).optional(),
  transferNumber: z.string().trim().max(32).optional(),
});

export const OutboundCallControlled = z.object({
  call: OutboundCallRecord,
  action: z.enum(['hangup', 'transfer', 'steer']),
  message: z.string(),
});
