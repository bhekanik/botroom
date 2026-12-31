import { z } from './schema.ts';

export const WhatsAppStatus = z.enum([
  'disconnected',
  'pairing',
  'connecting',
  'connected',
  'reconnecting',
  'logged_out',
  'error',
]);

export const WhatsAppPairingMode = z.enum(['qr', 'code']);

export const WhatsAppVoiceReplies = z.enum(['auto', 'always', 'never']);

export const WhatsApp = z.looseObject({
  storage: z.boolean(),
  connected: z.boolean(),
  status: WhatsAppStatus,
  ownerPhone: z.string().nullable(),
  botPhone: z.string().nullable(),
  defaultBotId: z.string().nullable(),
  voiceReplies: WhatsAppVoiceReplies,
  followUps: z.boolean(),
  qr: z.string().nullable(),
  pairingCode: z.string().nullable(),
  pairingMode: WhatsAppPairingMode.nullable(),
  lastError: z.string().nullable(),
  lastConnectedAt: z.string().nullable(),
  lastMessageAt: z.string().nullable(),
});

export const WhatsAppPairInput = z.strictObject({
  ownerPhone: z.string().min(1).max(40),
  mode: WhatsAppPairingMode.optional(),
  botPhone: z.string().min(1).max(40).optional(),
});

export const WhatsAppRecipientInput = z.strictObject({
  ownerPhone: z.string().min(1).max(40).optional(),
  defaultBotId: z.string().min(1).max(120).nullable().optional(),
  voiceReplies: WhatsAppVoiceReplies.optional(),
  followUps: z.boolean().optional(),
});

export const WhatsAppDisconnectInput = z.strictObject({
  logout: z.boolean().optional(),
});

export const WhatsAppTestResult = z.looseObject({
  status: z.literal('sent'),
  to: z.string(),
  from: z.string().nullable(),
  chunks: z.number().int(),
  messageIds: z.array(z.string()),
});
