import { z } from 'zod';

export const HEARTBEAT_OPERATIONS = [
  'heartbeat.read',
  'heartbeat.pause',
  'heartbeat.run',
  'heartbeat.quiet_hours',
  'heartbeat.runs',
  'quiet_hours.read',
  'quiet_hours.update',
] as const;

const Time = z.number().int();
const Count = z.number().int().nonnegative();
const Start = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const End = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);
const Label = z.string().min(1).max(80).optional();
const Day = z.number().int().min(0).max(6);

export const QuietWindow = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('daily'), start: Start, end: End, label: Label }),
  z.strictObject({
    kind: z.literal('weekly'),
    startDay: Day,
    start: Start,
    endDay: Day,
    end: End,
    label: Label,
  }),
]);
export const HeartbeatVerdict = z.enum(['no_change', 'prepped', 'notify', 'needs_you', 'blocked']);

export const BotHeartbeat = z.object({
  botId: z.string(),
  account: z.string(),
  state: z.enum(['active', 'dormant', 'paused', 'auto_paused']),
  intervalMinutes: z.number().int().positive(),
  nextBeatAt: Time.nullable(),
  morningTime: z.string().nullable(),
  quietWindows: z.array(QuietWindow),
  botQuietWindows: z.array(QuietWindow),
  reason: z.string().nullable(),
  agenda: z.string(),
  agendaRevision: Count,
  orientationDone: z.boolean(),
  consecutiveSilent: Count,
  consecutiveFailures: Count,
  quotaHoldUntil: Time.nullable(),
  pausedByOwner: z.boolean(),
  lastBeatAt: Time.nullable(),
  lastOutcome: HeartbeatVerdict.nullable(),
  lastSummary: z.string().nullable(),
  lastSummaryTainted: z.boolean().optional(),
  siblingChangeId: z.number().nullable(),
  updated: Time,
});
export const HeartbeatRun = z.object({
  id: z.string(),
  botId: z.string(),
  botName: z.string().optional(),
  account: z.string(),
  dueAt: Time,
  trigger: z.enum(['orientation', 'morning', 'periodic', 'manual']),
  deskChatId: z.string().nullable(),
  taskChatId: z.string().nullable(),
  runId: z.string().nullable(),
  status: z.enum(['pending', 'running', 'quiet', 'prepped', 'delivered', 'failed', 'interrupted']),
  verdict: HeartbeatVerdict.nullable(),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  failureSignature: z.string().nullable(),
  created: Time,
  finished: Time.nullable(),
});
export const QuietHours = z.object({
  account: z.string(),
  windows: z.array(QuietWindow),
  revision: Count,
  updated: Time.nullable(),
});
export const UpcomingWake = z.object({
  id: z.string(),
  title: z.string(),
  nextActionAt: Time,
  status: z.string(),
});
export const ActiveWatch = z.object({
  id: z.string(),
  kind: z.enum(['url', 'arrival']),
  label: z.string(),
  workItemId: z.string().nullable(),
  nextCheckAt: Time.nullable(),
});
export const BotHeartbeatDetails = z.object({
  heartbeat: BotHeartbeat,
  workspaceQuietHours: QuietHours,
  recentRuns: z.array(HeartbeatRun),
  upcomingWakes: z.array(UpcomingWake).optional(),
  activeWatches: z.array(ActiveWatch).optional(),
});
export const BotHeartbeatSaved = z.object({ heartbeat: BotHeartbeat });
export const BotHeartbeatRan = z.object({
  ran: z.boolean(),
  reason: z.string().optional(),
  runId: z.string().nullable().optional(),
  status: z.string().optional(),
  heartbeat: BotHeartbeat,
});
export const HeartbeatRuns = z.object({
  runs: z.array(HeartbeatRun),
  bots: z.array(BotHeartbeat.extend({ botName: z.string() })),
  workspaceQuietHours: QuietHours,
});

export const BotHeartbeatPause = z.strictObject({ paused: z.boolean() });
export const BotHeartbeatRunNow = z.strictObject({});
export const BotQuietHoursSet = z.strictObject({
  quietWindows: z.array(QuietWindow),
  expectedQuietWindows: z.array(QuietWindow).optional(),
});
export const QuietHoursSet = z.strictObject({
  windows: z.array(QuietWindow),
  expectedRevision: Count.optional(),
});
