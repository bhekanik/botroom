import { z } from 'zod';
import { JsonValue } from './operations.ts';

export const ROUTINE_SCRIPT_OPERATIONS = [
  'routine_scripts.list',
  'routine_scripts.read',
  'routine_scripts.delete',
  'routine_scripts.reset_state',
] as const;

const Time = z.number().int();
const Count = z.number().int().nonnegative();

export const RoutineScriptStatus = z.enum(['ok', 'error', 'blocked']);

export const RoutineScriptLive = z.object({
  status: z.enum(['running', 'waiting']),
  startedAt: Time,
  wakeAt: Time.nullable(),
  waitingFor: z.array(z.string()),
});

export const RoutineScriptSummary = z.object({
  name: z.string(),
  description: z.string(),
  version: z.number().int().positive(),
  runCount: Count,
  successCount: Count,
  failureCount: Count,
  lastRunAt: Time.nullable(),
  lastStatus: RoutineScriptStatus.nullable(),
  lastDurationMs: Count.nullable(),
  hasState: z.boolean(),
  updatedAt: Time,
  live: RoutineScriptLive.nullable().optional(),
});

export const RoutineScriptRecord = RoutineScriptSummary.extend({
  id: z.string(),
  code: z.string(),
  sha256: z.string(),
  inputExample: z.record(z.string(), JsonValue).nullable(),
  state: JsonValue.nullable(),
  lastError: z.string().nullable(),
  createdAt: Time,
});

export const BotRoutineScripts = z.object({
  botId: z.string(),
  scripts: z.array(RoutineScriptSummary),
});

export const BotRoutineScriptDetail = z.object({
  botId: z.string(),
  script: RoutineScriptRecord,
});

export const BotRoutineScriptDeleted = z.object({
  botId: z.string(),
  name: z.string(),
  deleted: z.boolean(),
});

export const BotRoutineScriptAction = z.strictObject({});
