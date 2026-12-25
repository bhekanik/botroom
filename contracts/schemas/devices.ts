import { z } from 'zod';
import { OperationId } from './chat.ts';

export const DEVICE_OPERATIONS = [
  'devices.read',
  'devices.register',
  'devices.remove',
  'devices.test',
  'live-activities.register',
  'live-activities.end',
] as const;
export const DeviceRegister = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{64,200}$/),
  platform: z.enum(['ios', 'macos']),
  environment: z.enum(['sandbox', 'production']),
  bundleId: z.string().min(1).max(155),
  appBuild: z.string().min(1).max(64),
  voipToken: z
    .string()
    .regex(/^[0-9a-f]{64,200}$/)
    .nullable()
    .optional(),
});
export const DeviceRemove = z.strictObject({ id: z.uuid() });
export const DeviceTest = z.strictObject({ id: z.uuid() });
export const Device = z.object({
  id: z.uuid(),
  platform: z.enum(['ios', 'macos']),
  environment: z.enum(['sandbox', 'production']),
  appBuild: z.string(),
  label: z.string(),
  createdAt: z.number().int(),
  lastSeenAt: z.number().int(),
  lastSuccessAt: z.number().int().nullable(),
  hasVoipToken: z.boolean().optional(),
});
export const DeviceList = z.object({ devices: z.array(Device) });
export const DeviceRegistered = z.object({ id: z.uuid(), registeredAt: z.number().int() });
export const DeviceRemoved = z.object({ removed: z.boolean() });
export const DeviceTested = z.object({ delivered: z.boolean() });

export const LiveActivityRegister = z.strictObject({
  activityId: z.string().min(1).max(200),
  token: z.string().regex(/^[0-9a-f]{32,400}$/),
  environment: z.enum(['sandbox', 'production']),
  botId: z.string().min(1).max(200),
  chatId: z.string().min(1).max(200),
  startedAt: z.number().int().positive(),
});
export const LiveActivityRegistered = z.object({ id: z.string() });
export const LiveActivityEnd = z.strictObject({ activityId: z.string().min(1).max(200) });
export const LiveActivityEnded = z.object({ ended: z.boolean() });

export const BotNotificationsUpdate = z.strictObject({
  operationId: OperationId,
  muted: z.boolean(),
});
export const BotNotificationsUpdated = z.object({ botId: z.string(), muted: z.boolean() });
