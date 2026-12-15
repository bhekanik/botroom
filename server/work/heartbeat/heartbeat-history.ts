import type { DatabaseSync } from 'node:sqlite';
import type { Timestamp } from '../units.ts';
import {
  combinedBotQuietWindows,
  trimOptional,
  type BotHeartbeatRow,
  type BotHeartbeatState,
  type HeartbeatOutcomeRecord,
  type HeartbeatTrigger,
  type HeartbeatVerdict,
  type PendingHeartbeatDelivery,
} from './heartbeat-schema.ts';
import { HEARTBEAT_LIMITS, clampNextBeatAt, computeNextBeatAt } from './heartbeat-runs.ts';
import {
  hasPassedMorningToday,
  localPlanDay,
  nextAllowedAt,
  nextDayMorningAt,
  type QuietWindow,
} from './quiet-windows.ts';

export function detectTrigger(row: BotHeartbeatRow): HeartbeatTrigger {
  return row.orientationDone === 0 ? 'orientation' : 'morning';
}

export function verdictToRunEvent(
  verdict: HeartbeatVerdict,
  shouldDeliver: boolean,
): 'quiet' | 'prepped' | 'deliver' {
  if (shouldDeliver) return 'deliver';
  if (verdict === 'prepped') return 'prepped';
  return 'quiet';
}

const QUOTA_HOLD_DEFAULT_MS = 60 * 60_000;

export function parseQuotaHoldMs(message: string): number | null {
  const lower = message.toLowerCase();
  if (!/(quota|rate.?limit|429|usage limit|too many requests)/i.test(lower)) return null;
  const secMatch = lower.match(/retry[- ]after\s+(\d+)\s*(?:seconds?|sec|s)\b/);
  if (secMatch) return Math.max(60_000, Number(secMatch[1]) * 1000);
  const minMatch = lower.match(/\b(\d+)\s*(?:minutes?|mins?|min|m)\b/);
  if (minMatch) return Math.max(60_000, Number(minMatch[1]) * 60_000);
  return QUOTA_HOLD_DEFAULT_MS;
}

export type SettlementOptions = {
  verdict: HeartbeatVerdict;
  summary: string | null;
  fingerprint: string | null;
  nextIntervalMinutes?: number | null;
  nextBeatAt?: Timestamp | null;
  deferredDeliveryAt?: Timestamp | null;
  pendingDelivery?: PendingHeartbeatDelivery | null;
  planDay?: string | null;
  hasOpenWork?: boolean;
  reason?: string | null;
  lastSummaryTainted?: boolean;
  orientationDone?: boolean;
  configuredDuringBeat?: boolean;
};

export function parsePendingDelivery(
  raw: string | null | undefined,
): PendingHeartbeatDelivery | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingHeartbeatDelivery>;
    if (typeof parsed.heartbeatRunId === 'string' && typeof parsed.summary === 'string') {
      return parsed as PendingHeartbeatDelivery;
    }
  } catch {}
  return null;
}

export function recordBotSettlement(options: {
  db: DatabaseSync;
  current: BotHeartbeatRow | null;
  botId: string;
  workspaceQuiet: readonly QuietWindow[];
  zone: string | null;
  at: Timestamp;
  settlement: SettlementOptions;
}): void {
  const { db, current, botId, workspaceQuiet, zone, at, settlement } = options;
  if (!current) return;
  const failClosedOrientation = Boolean(
    settlement.orientationDone && current.orientationDone === 0 && current.dailyRole === 0,
  );
  const pendingJson =
    settlement.pendingDelivery !== undefined
      ? settlement.pendingDelivery
        ? JSON.stringify(settlement.pendingDelivery)
        : null
      : current.pendingDeliveryJson;
  const temporaryDone = Boolean(
    !settlement.orientationDone &&
    current.state === 'active' &&
    current.dailyRole === 0 &&
    settlement.hasOpenWork === false &&
    !pendingJson,
  );
  const nextState: BotHeartbeatState =
    failClosedOrientation || temporaryDone ? 'dormant' : current.state;
  const quiet = settlement.verdict === 'no_change';
  const consecutiveSilent =
    quiet && !settlement.configuredDuringBeat ? current.consecutiveSilent + 1 : 0;
  const intervalMinutes = HEARTBEAT_LIMITS.defaultIntervalMinutes;
  const morning = current.morningTime ?? HEARTBEAT_LIMITS.defaultMorningTime;
  let nextBeatAt: Timestamp | null = null;
  if (nextState === 'active' && current.pausedByOwner === 0) {
    const keepConfigured =
      settlement.configuredDuringBeat &&
      settlement.nextBeatAt == null &&
      current.nextBeatAt !== null &&
      current.nextBeatAt > at;
    const clampedRequested =
      settlement.nextBeatAt != null ? clampNextBeatAt(settlement.nextBeatAt, at) : null;
    const baseNext = keepConfigured
      ? current.nextBeatAt!
      : (clampedRequested ??
        (settlement.planDay
          ? nextDayMorningAt(at, morning, zone)
          : computeNextBeatAt(at, intervalMinutes, morning, zone)));
    const preservedPendingAt =
      settlement.pendingDelivery === undefined && current.pendingDeliveryJson && current.nextBeatAt
        ? current.nextBeatAt
        : null;
    const raw =
      settlement.deferredDeliveryAt != null
        ? Math.min(baseNext, settlement.deferredDeliveryAt)
        : preservedPendingAt != null
          ? Math.min(baseNext, preservedPendingAt)
          : baseNext;
    nextBeatAt = nextAllowedAt(raw, workspaceQuiet, combinedBotQuietWindows(current), zone);
  }
  const reason =
    settlement.reason !== undefined
      ? (trimOptional(settlement.reason, HEARTBEAT_LIMITS.reasonMaxChars, 'Reason') ??
        current.reason)
      : current.reason;
  const nextPlanDay =
    settlement.planDay === null
      ? current.lastPlanDay
      : (settlement.planDay ??
        (settlement.orientationDone ? current.lastPlanDay : localPlanDay(at, zone)));
  db.prepare(
    `UPDATE bot_heartbeats
     SET state=?, intervalMinutes=?, nextBeatAt=?, reason=?, orientationDone=CASE WHEN ? THEN 1 ELSE orientationDone END,
         siblingChangeId=CASE WHEN ? THEN NULL ELSE siblingChangeId END, consecutiveSilent=?, consecutiveFailures=0, quotaHoldUntil=NULL,
         lastBeatAt=?, lastPlanDay=?, pendingDeliveryJson=?, lastOutcome=?, lastSummary=?, lastSummaryTainted=?, lastFingerprint=?, updated=?
     WHERE botId=?`,
  ).run(
    nextState,
    intervalMinutes,
    nextBeatAt,
    reason,
    settlement.orientationDone ? 1 : 0,
    settlement.nextIntervalMinutes != null ? 1 : 0,
    consecutiveSilent,
    at,
    nextPlanDay,
    pendingJson,
    settlement.verdict,
    settlement.summary ? settlement.summary.slice(0, HEARTBEAT_LIMITS.summaryMaxChars) : null,
    settlement.lastSummaryTainted ? 1 : 0,
    settlement.fingerprint,
    at,
    botId,
  );
}

export function clearBotPendingDelivery(options: {
  db: DatabaseSync;
  current: BotHeartbeatRow | null;
  botId: string;
  hasOpenWork: boolean;
  workspaceQuiet: readonly QuietWindow[];
  zone: string | null;
  at: Timestamp;
}): void {
  const { db, current, botId, hasOpenWork, workspaceQuiet, zone, at } = options;
  if (!current) return;
  const nextState: BotHeartbeatState =
    current.state === 'active' && current.dailyRole === 0 && !hasOpenWork
      ? 'dormant'
      : current.state;
  let nextBeatAt: Timestamp | null = null;
  if (nextState === 'active' && current.pausedByOwner === 0) {
    const morning = current.morningTime ?? HEARTBEAT_LIMITS.defaultMorningTime;
    const today = localPlanDay(at, zone);
    const raw =
      current.lastPlanDay === today
        ? nextDayMorningAt(at, morning, zone)
        : hasPassedMorningToday(at, null, morning, zone)
          ? at + 60_000
          : computeNextBeatAt(at, HEARTBEAT_LIMITS.defaultIntervalMinutes, morning, zone);
    nextBeatAt = nextAllowedAt(raw, workspaceQuiet, combinedBotQuietWindows(current), zone);
  }
  db.prepare(
    `UPDATE bot_heartbeats SET state=?, nextBeatAt=?, pendingDeliveryJson=NULL, updated=? WHERE botId=?`,
  ).run(nextState, nextBeatAt, at, botId);
}

export function scheduleBotAfterDream(options: {
  db: DatabaseSync;
  current: BotHeartbeatRow | null;
  botId: string;
  hasOpenWork: boolean;
  workspaceQuiet: readonly QuietWindow[];
  zone: string | null;
  at: Timestamp;
}): void {
  const { db, current, botId, hasOpenWork, workspaceQuiet, zone, at } = options;
  if (!current || current.pausedByOwner === 1) return;
  if (current.state === 'paused' || current.state === 'auto_paused') return;
  if (current.state === 'dormant' && !hasOpenWork) return;
  const morning = current.morningTime ?? HEARTBEAT_LIMITS.defaultMorningTime;
  const today = localPlanDay(at, zone);
  const raw =
    current.lastPlanDay === today
      ? nextDayMorningAt(at, morning, zone)
      : computeNextBeatAt(at, HEARTBEAT_LIMITS.defaultIntervalMinutes, morning, zone);
  const nextBeatAt = nextAllowedAt(raw, workspaceQuiet, combinedBotQuietWindows(current), zone);
  if (nextBeatAt === null) return;
  db.prepare(
    `UPDATE bot_heartbeats SET state='active', morningTime=COALESCE(morningTime, ?),
     nextBeatAt=CASE WHEN nextBeatAt IS NULL OR nextBeatAt>? THEN ? ELSE nextBeatAt END, updated=?
     WHERE botId=?`,
  ).run(morning, nextBeatAt, nextBeatAt, at, botId);
}

export function outcomeForTask(
  db: DatabaseSync,
  taskChatId: string | null | undefined,
  runId: string | null | undefined,
): HeartbeatOutcomeRecord | null {
  if (runId) {
    const direct = db.prepare('SELECT * FROM heartbeat_outcomes WHERE runId=?').get(runId) as
      | HeartbeatOutcomeRecord
      | undefined;
    if (direct) return direct;
  }
  if (!taskChatId) return null;
  try {
    let rootRunId: string | null = null;
    if (runId) {
      try {
        const row = db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId) as
          | { rootRunId?: string | null }
          | undefined;
        rootRunId = row?.rootRunId ?? null;
      } catch {}
    }
    if (rootRunId) {
      return (
        (db
          .prepare(
            `SELECT o.* FROM heartbeat_outcomes o
             JOIN runs r ON r.id=o.runId
             WHERE r.rootRunId=? ORDER BY o.created DESC, o.rowid DESC LIMIT 1`,
          )
          .get(rootRunId) as HeartbeatOutcomeRecord | undefined) ?? null
      );
    }
    return (
      (db
        .prepare(
          `SELECT o.* FROM heartbeat_outcomes o
           JOIN runs r ON r.id=o.runId
           WHERE r.chatId=? ORDER BY o.created DESC, o.rowid DESC LIMIT 1`,
        )
        .get(taskChatId) as HeartbeatOutcomeRecord | undefined) ?? null
    );
  } catch {
    return null;
  }
}

export function activeDedupeKeys(db: DatabaseSync, botId: string, now: Timestamp): string[] {
  return (
    db
      .prepare(
        'SELECT dedupeKey FROM heartbeat_dedupe WHERE botId=? AND cooldownUntil>? AND tainted=0 ORDER BY lastSentAt DESC LIMIT 20',
      )
      .all(botId, now) as { dedupeKey: string }[]
  ).map((r) => r.dedupeKey);
}

export function recentDeliveredSummaries(
  db: DatabaseSync,
  botId: string,
  now: Timestamp,
  limit = 5,
): { at: Timestamp; summary: string }[] {
  const floor = now - 48 * 3_600_000;
  return db
    .prepare(
      `SELECT COALESCE(finished, created) AS at, summary FROM heartbeat_runs
       WHERE botId=? AND status='delivered' AND tainted=0 AND summary IS NOT NULL AND COALESCE(finished, created)>=?
       ORDER BY created DESC, rowid DESC LIMIT ?`,
    )
    .all(botId, floor, limit) as { at: Timestamp; summary: string }[];
}

export function hasDuplicateDelivery(
  db: DatabaseSync,
  botId: string,
  summary: string,
  now: Timestamp,
  windowMs = 24 * 3_600_000,
): boolean {
  const normalized = summary.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return false;
  const floor = now - windowMs;
  const rows = db
    .prepare(
      `SELECT summary FROM heartbeat_runs
       WHERE botId=? AND status='delivered' AND summary IS NOT NULL AND COALESCE(finished, created)>?`,
    )
    .all(botId, floor) as { summary: string }[];
  return rows.some(
    (entry) => entry.summary.trim().toLowerCase().replace(/\s+/g, ' ') === normalized,
  );
}

export async function flushPendingDelivery(options: {
  row: BotHeartbeatRow;
  pending: PendingHeartbeatDelivery;
  at: Timestamp;
  hasOpenWork: boolean;
  db: DatabaseSync;
  isDedupeSuppressed: (botId: string, dedupeKey: string, now: Timestamp) => boolean;
  recordDedupe: (
    botId: string,
    dedupeKey: string,
    cooldownMinutes: number,
    now: Timestamp,
    tainted: boolean,
  ) => void;
  clearPending: () => void;
  onDeliveryFailed: (error: unknown) => void;
  deliver: (
    heartbeatRunId: string,
    who: { botId: string; account: string; title: string },
    content: string,
    result: { deskChatId?: string; taskChatId?: string; runId?: string },
  ) => Promise<void>;
  onChanged?: () => void;
}): Promise<{ ran: boolean; runId: string | null; status: string }> {
  const { row, pending, at, db } = options;
  const suppressed =
    (pending.dedupeKey && options.isDedupeSuppressed(row.botId, pending.dedupeKey, at)) ||
    hasDuplicateDelivery(db, row.botId, pending.summary, at);
  if (!suppressed) {
    try {
      await options.deliver(
        pending.heartbeatRunId,
        { botId: row.botId, account: row.account, title: pending.title },
        pending.summary,
        {
          deskChatId: pending.deskChatId ?? undefined,
          taskChatId: pending.taskChatId ?? undefined,
          runId: pending.runId ?? undefined,
        },
      );
    } catch (error) {
      options.onDeliveryFailed(error);
      return { ran: true, runId: pending.runId, status: 'failed' };
    }
    db.prepare('UPDATE heartbeat_runs SET status=?, tainted=?, finished=? WHERE id=?').run(
      'delivered',
      pending.tainted ? 1 : 0,
      at,
      pending.heartbeatRunId,
    );
    if (pending.dedupeKey) {
      options.recordDedupe(
        row.botId,
        pending.dedupeKey,
        pending.cooldownMinutes ?? HEARTBEAT_LIMITS.defaultDedupeCooldownMinutes,
        at,
        pending.tainted,
      );
    }
  }
  options.clearPending();
  options.onChanged?.();
  return { ran: true, runId: pending.runId, status: suppressed ? 'quiet' : 'delivered' };
}
