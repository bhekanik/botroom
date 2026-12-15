import { z } from 'zod';
import { OperationId } from './chat.ts';

export const MEETING_MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export const MEETING_OPERATIONS = [
  'meetings.list',
  'meetings.create',
  'meetings.audio',
  'meetings.delete',
] as const;

export const MeetingStatus = z.enum(['processing', 'ready', 'failed']);
export type MeetingStatusValue = z.infer<typeof MeetingStatus>;

export const MeetingRecord = z.object({
  id: z.uuid(),
  botId: z.string().min(1),
  botName: z.string(),
  chatId: z.string().min(1),
  title: z.string().min(1),
  durationSec: z.number().int().min(0),
  status: MeetingStatus,
  transcript: z.string(),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.number().int(),
  completedAt: z.number().int().nullable(),
});
export type MeetingRecordValue = z.infer<typeof MeetingRecord>;

export const MeetingList = z.object({
  meetings: z.array(MeetingRecord),
});

export const MeetingCreate = z.strictObject({
  botId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(200).optional(),
  transcript: z.string().trim().min(1).max(200_000),
  durationSec: z.number().int().min(0).max(14_400).optional(),
  operationId: OperationId,
});

export const MeetingAudioQuery = z.strictObject({
  botId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(200).optional(),
  durationSec: z
    .string()
    .regex(/^\d{1,5}$/)
    .optional(),
  operationId: OperationId,
});

export const MeetingCreated = z.object({
  meeting: MeetingRecord,
  replayed: z.boolean(),
});

export const MeetingDelete = z.strictObject({});

export const MeetingDeleted = z.object({
  id: z.string(),
  deleted: z.boolean(),
});
