import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock, Timestamp } from '../units.ts';
import {
  combinedBotQuietWindows,
  type BotHeartbeatRow,
  type HeartbeatOutcomeRecord,
  type HeartbeatRunRow,
  type HeartbeatTrigger,
  type HeartbeatVerdict,
  type WorkspaceQuietHoursRow,
} from './heartbeat-schema.ts';
import {
  isMorningAt,
  nextAllowedAt,
  nextMorningAt,
  normalizeQuietWindows,
  parseStoredQuietWindows,
  sameDayMorningAt,
  type QuietWindow,
} from './quiet-windows.ts';

export const HEARTBEAT_LIMITS = Object.freeze({
  minIntervalMinutes: 15,
  maxIntervalMinutes: 10_080,
  defaultIntervalMinutes: 1440,
  restingCapMinutes: 1440,
  defaultMorningTime: '08:00',
  maxConsecutiveFailures: 8,
  failureBackoffMs: 15 * 60_000,
  failureAlertCooldownMs: 6 * 3_600_000,
  defaultDedupeCooldownMinutes: 1440,
  agendaMaxChars: 16_384,
  reasonMaxChars: 300,
  summaryMaxChars: 1200,
  defaultDailyCapMicros: 1_000_000,
});

export type WorkspaceQuietHoursView = {
  account: string;
  windows: QuietWindow[];
  revision: number;
  updated: Timestamp | null;
};

export const heartbeatRunTransitions = Object.freeze({
  claim: Object.freeze({ from: Object.freeze([]), to: 'pending' as const }),
  start: Object.freeze({ from: Object.freeze(['pending']), to: 'running' as const }),
  quiet: Object.freeze({ from: Object.freeze(['running']), to: 'quiet' as const }),
  prepped: Object.freeze({ from: Object.freeze(['running']), to: 'prepped' as const }),
  deliver: Object.freeze({ from: Object.freeze(['running']), to: 'delivered' as const }),
  fail: Object.freeze({ from: Object.freeze(['running']), to: 'failed' as const }),
  interrupt: Object.freeze({
    from: Object.freeze(['pending', 'running']),
    to: 'interrupted' as const,
  }),
});
export type HeartbeatRunEvent = keyof typeof heartbeatRunTransitions;

const INTERRUPTED = 'Botroom restarted while this heartbeat was running.';
const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function clampIntervalMinutes(value: number): number {
  const rounded = Math.round(value);
  return Math.min(
    Math.max(rounded, HEARTBEAT_LIMITS.minIntervalMinutes),
    HEARTBEAT_LIMITS.maxIntervalMinutes,
  );
}

export function clampNextBeatAt(target: Timestamp, now: Timestamp): Timestamp {
  const minAt = now + HEARTBEAT_LIMITS.minIntervalMinutes * 60_000;
  const maxAt = now + HEARTBEAT_LIMITS.maxIntervalMinutes * 60_000;
  return Math.min(Math.max(Math.round(target), minAt), maxAt);
}

export function computeNextBeatAt(
  after: Timestamp,
  _intervalMinutes: number,
  morningTime: string | null,
  timezone: string | null,
): Timestamp {
  const clockTime = morningTime ?? HEARTBEAT_LIMITS.defaultMorningTime;
  return nextMorningAt(after, clockTime, timezone);
}

export function normalizeFailureSignature(message: string): string {
  return message
    .toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec|seconds|m|min|minutes|h|hours)\b/g, '<dur>')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export class HeartbeatRuns {
  declare db: DatabaseSync;
  declare now: Clock;
  declare timezone: () => string | null;
  declare followedTimezone: string | null;

  constructor(db: DatabaseSync, now: Clock = Date.now, timezone: () => string | null = () => null) {
    this.db = db;
    this.now = now;
    this.timezone = timezone;
    this.followedTimezone = timezone();
  }

  quietHours(account: string): WorkspaceQuietHoursView {
    const row = this.db
      .prepare('SELECT * FROM workspace_quiet_hours WHERE account=?')
      .get(account) as WorkspaceQuietHoursRow | undefined;
    return {
      account,
      windows: parseStoredQuietWindows(row?.windowsJson),
      revision: row?.revision ?? 0,
      updated: row?.updated ?? null,
    };
  }

  setQuietHours(
    account: string,
    windowsInput: unknown,
    expectedRevision?: number,
  ): WorkspaceQuietHoursView {
    const windows = normalizeQuietWindows(windowsInput);
    const current = this.quietHours(account);
    if (expectedRevision !== undefined && expectedRevision !== current.revision)
      throw new Error('Quiet hours changed while you were editing. Reload and try again.');
    this.followTimezone();
    const at = this.now();
    const nextRevision = current.revision + 1;
    this.db
      .prepare(
        `INSERT INTO workspace_quiet_hours (account, windowsJson, revision, updated)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(account) DO UPDATE SET windowsJson=excluded.windowsJson, revision=excluded.revision, updated=excluded.updated`,
      )
      .run(account, JSON.stringify(windows), nextRevision, at);
    const active = this.db
      .prepare(
        `SELECT botId, nextBeatAt, intervalMinutes, quietWindowsJson, ownerQuietWindowsJson FROM bot_heartbeats
         WHERE account=? AND state='active' AND pausedByOwner=0`,
      )
      .all(account) as {
      botId: string;
      nextBeatAt: Timestamp | null;
      intervalMinutes: number;
      quietWindowsJson: string;
      ownerQuietWindowsJson: string;
    }[];
    for (const row of active) {
      const botWindows = [
        ...parseStoredQuietWindows(row.ownerQuietWindowsJson),
        ...parseStoredQuietWindows(row.quietWindowsJson),
      ];
      const base = row.nextBeatAt ?? at + clampIntervalMinutes(row.intervalMinutes) * 60_000;
      const shifted = nextAllowedAt(base, windows, botWindows, this.followedTimezone);
      if (shifted !== row.nextBeatAt) {
        this.db
          .prepare('UPDATE bot_heartbeats SET nextBeatAt=?, updated=? WHERE botId=?')
          .run(shifted, at, row.botId);
      }
    }
    return { account, windows, revision: nextRevision, updated: at };
  }

  followTimezone(): boolean {
    const from = this.followedTimezone;
    const to = this.timezone();
    if (from === to) return false;
    this.followedTimezone = to;
    const at = this.now();
    const rows = this.db
      .prepare(`SELECT * FROM bot_heartbeats WHERE state<>'dormant' AND nextBeatAt > ?`)
      .all(at) as BotHeartbeatRow[];
    for (const row of rows) {
      const morningTime = row.morningTime ?? HEARTBEAT_LIMITS.defaultMorningTime;
      const held = row.nextBeatAt!;
      if (!isMorningAt(held, morningTime, from)) continue;
      const next = nextAllowedAt(
        Math.max(at, sameDayMorningAt(held, morningTime, from, to)),
        this.quietHours(row.account).windows,
        combinedBotQuietWindows(row),
        to,
      );
      this.db
        .prepare('UPDATE bot_heartbeats SET nextBeatAt=?, updated=? WHERE botId=?')
        .run(next, at, row.botId);
    }
    return true;
  }

  hasActiveRun(botId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM heartbeat_runs WHERE botId=? AND status IN ('pending','running') LIMIT 1",
        )
        .get(botId),
    );
  }

  claim(input: {
    botId: string;
    account: string;
    dueAt: Timestamp;
    trigger: HeartbeatTrigger;
  }): string | null {
    if (this.hasActiveRun(input.botId)) return null;
    const id = randomUUID();
    const inserted = this.db
      .prepare(
        `INSERT OR IGNORE INTO heartbeat_runs
         (id, botId, account, dueAt, trigger, status, created)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(id, input.botId, input.account, input.dueAt, input.trigger, this.now());
    if (!inserted.changes) return null;
    return this.advance(id, 'start') ? id : null;
  }

  attachTask(id: string, deskChatId: string, taskChatId: string): void {
    this.db
      .prepare('UPDATE heartbeat_runs SET deskChatId=?, taskChatId=? WHERE id=?')
      .run(deskChatId, taskChatId, id);
  }

  advance(
    id: string,
    event: HeartbeatRunEvent,
    fields: {
      deskChatId?: string | null;
      taskChatId?: string | null;
      runId?: string | null;
      verdict?: HeartbeatVerdict | null;
      summary?: string | null;
      tainted?: boolean;
      error?: string | null;
      failureSignature?: string | null;
    } = {},
  ): boolean {
    const rule = heartbeatRunTransitions[event];
    if (!rule.from.length) return false;
    const terminal = event !== 'start';
    const sets: string[] = ['status=?'];
    const params: (string | number | null)[] = [rule.to];
    if (fields.deskChatId !== undefined) {
      sets.push('deskChatId=?');
      params.push(fields.deskChatId);
    }
    if (fields.taskChatId !== undefined) {
      sets.push('taskChatId=?');
      params.push(fields.taskChatId);
    }
    if (fields.runId !== undefined) {
      sets.push('runId=?');
      params.push(fields.runId);
    }
    if (fields.verdict !== undefined) {
      sets.push('verdict=?');
      params.push(fields.verdict);
    }
    if (fields.summary !== undefined) {
      sets.push('summary=?');
      params.push(
        fields.summary ? fields.summary.slice(0, HEARTBEAT_LIMITS.summaryMaxChars) : null,
      );
    }
    if (fields.tainted !== undefined) {
      sets.push('tainted=?');
      params.push(fields.tainted ? 1 : 0);
    }
    if (fields.error !== undefined) {
      sets.push('error=?');
      params.push(fields.error ? fields.error.slice(0, 800) : null);
    }
    if (fields.failureSignature !== undefined) {
      sets.push('failureSignature=?');
      params.push(fields.failureSignature);
    }
    if (terminal) {
      sets.push('finished=?');
      params.push(this.now());
    }
    const changed = this.db
      .prepare(
        `UPDATE heartbeat_runs SET ${sets.join(',')} WHERE id=? AND status IN (${marks(rule.from)})`,
      )
      .run(...params, id, ...rule.from).changes;
    return changed > 0;
  }

  recoverInterrupted(deferBot: (botId: string) => void): number {
    const rows = this.db
      .prepare(
        `SELECT id, botId FROM heartbeat_runs WHERE status IN (${marks(heartbeatRunTransitions.interrupt.from)})`,
      )
      .all(...heartbeatRunTransitions.interrupt.from) as { id: string; botId: string }[];
    let recovered = 0;
    for (const row of rows) {
      if (!this.advance(row.id, 'interrupt', { error: INTERRUPTED })) continue;
      deferBot(row.botId);
      recovered++;
    }
    return recovered;
  }

  countAsSent(id: string): void {
    const sent = this.db
      .prepare(
        `SELECT h.botId, o.summary, o.dedupeKey, o.cooldownMinutes, o.tainted
         FROM heartbeat_runs h JOIN runs r ON r.chatId=h.taskChatId
         JOIN heartbeat_outcomes o ON o.runId=r.id
         WHERE h.id=? ORDER BY o.created DESC LIMIT 1`,
      )
      .get(id) as
      | (Pick<HeartbeatOutcomeRecord, 'summary' | 'dedupeKey' | 'cooldownMinutes' | 'tainted'> & {
          botId: string;
        })
      | undefined;
    if (!sent) return;
    if (sent.dedupeKey)
      this.recordDedupe(
        sent.botId,
        sent.dedupeKey,
        sent.cooldownMinutes ?? undefined,
        this.now(),
        Boolean(sent.tainted),
      );
    this.db.prepare('UPDATE heartbeat_runs SET tainted=? WHERE id=?').run(sent.tainted ? 1 : 0, id);
    this.db
      .prepare('UPDATE bot_heartbeats SET lastSummary=?, lastSummaryTainted=? WHERE botId=?')
      .run(sent.summary, sent.tainted ?? 0, sent.botId);
  }

  isHeartbeatTask(chatId: string | null | undefined): boolean {
    return this.heartbeatTaskTrigger(chatId) !== null;
  }

  heartbeatTaskTrigger(chatId: string | null | undefined): HeartbeatTrigger | null {
    if (!chatId) return null;
    const row = this.db
      .prepare('SELECT trigger FROM heartbeat_runs WHERE taskChatId=? LIMIT 1')
      .get(chatId) as { trigger: HeartbeatTrigger } | undefined;
    return row?.trigger ?? null;
  }

  recent(account: string, botId?: string | null, limit = 40): HeartbeatRunRow[] {
    const capped = Math.min(Math.max(Math.round(limit), 1), 100);
    if (botId) {
      return this.db
        .prepare(
          'SELECT * FROM heartbeat_runs WHERE account=? AND botId=? ORDER BY created DESC LIMIT ?',
        )
        .all(account, botId, capped) as HeartbeatRunRow[];
    }
    return this.db
      .prepare('SELECT * FROM heartbeat_runs WHERE account=? ORDER BY created DESC LIMIT ?')
      .all(account, capped) as HeartbeatRunRow[];
  }

  saveOutcome(record: Omit<HeartbeatOutcomeRecord, 'created'>): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO heartbeat_outcomes
         (runId, verdict, summary, dedupeKey, cooldownMinutes, nextIntervalMinutes, nextBeatAt, reason, tainted, created)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.runId,
        record.verdict,
        record.summary,
        record.dedupeKey,
        record.cooldownMinutes,
        record.nextIntervalMinutes,
        record.nextBeatAt,
        record.reason,
        record.tainted ? 1 : 0,
        this.now(),
      );
  }

  outcomeFor(runId: string): HeartbeatOutcomeRecord | null {
    return (
      (this.db.prepare('SELECT * FROM heartbeat_outcomes WHERE runId=?').get(runId) as
        | HeartbeatOutcomeRecord
        | undefined) ?? null
    );
  }

  isDedupeSuppressed(botId: string, dedupeKey: string, now: Timestamp = this.now()): boolean {
    const row = this.db
      .prepare('SELECT cooldownUntil FROM heartbeat_dedupe WHERE botId=? AND dedupeKey=?')
      .get(botId, dedupeKey) as { cooldownUntil: Timestamp } | undefined;
    return Boolean(row && row.cooldownUntil > now);
  }

  recordDedupe(
    botId: string,
    dedupeKey: string,
    cooldownMinutes: number = HEARTBEAT_LIMITS.defaultDedupeCooldownMinutes,
    now: Timestamp = this.now(),
    tainted = false,
  ): void {
    const until = now + Math.max(1, Math.round(cooldownMinutes)) * 60_000;
    this.db
      .prepare(
        `INSERT INTO heartbeat_dedupe (botId, dedupeKey, cooldownUntil, lastSentAt, tainted)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(botId, dedupeKey) DO UPDATE SET cooldownUntil=excluded.cooldownUntil, lastSentAt=excluded.lastSentAt, tainted=excluded.tainted`,
      )
      .run(botId, dedupeKey.slice(0, 200), until, now, tainted ? 1 : 0);
  }

  recordFailure(
    current: BotHeartbeatRow | null,
    account: string,
    message: string,
    timezone: string | null,
    quotaHoldMs?: number | null,
  ): { autoPaused: boolean; signature: string; shouldAlert: boolean } {
    const signature = normalizeFailureSignature(message);
    if (!current) return { autoPaused: false, signature, shouldAlert: false };
    const at = this.now();
    if (quotaHoldMs && quotaHoldMs > 0) {
      const cappedMs = Math.min(quotaHoldMs, HEARTBEAT_LIMITS.maxIntervalMinutes * 60_000);
      const until = at + cappedMs;
      const keepPending = Boolean(current.pendingDeliveryJson && current.nextBeatAt !== null);
      const nextBeatAt = keepPending
        ? Math.min(current.nextBeatAt!, until)
        : Math.max(current.nextBeatAt ?? 0, until);
      this.db
        .prepare(
          'UPDATE bot_heartbeats SET quotaHoldUntil=?, nextBeatAt=?, updated=? WHERE botId=?',
        )
        .run(until, nextBeatAt, at, current.botId);
      return { autoPaused: false, signature, shouldAlert: false };
    }
    const failures = current.consecutiveFailures + 1;
    const autoPaused = failures >= HEARTBEAT_LIMITS.maxConsecutiveFailures;
    const newlyAutoPaused = autoPaused && current.state !== 'auto_paused';
    const backoff = Math.min(
      HEARTBEAT_LIMITS.failureBackoffMs * 2 ** Math.min(failures - 1, 5),
      6 * 3_600_000,
    );
    const backedOff = nextAllowedAt(
      at + backoff,
      this.quietHours(account).windows,
      combinedBotQuietWindows(current),
      timezone,
    );
    const keepPending = Boolean(current.pendingDeliveryJson && current.nextBeatAt !== null);
    const nextBeatAt = autoPaused
      ? null
      : keepPending && backedOff !== null
        ? Math.min(current.nextBeatAt!, backedOff)
        : backedOff;
    this.db
      .prepare(
        `UPDATE bot_heartbeats
         SET consecutiveFailures=?, state=CASE WHEN ? THEN 'auto_paused' ELSE state END,
             nextBeatAt=?, lastSummary=?, updated=?
         WHERE botId=?`,
      )
      .run(
        failures,
        autoPaused ? 1 : 0,
        nextBeatAt,
        message.slice(0, HEARTBEAT_LIMITS.summaryMaxChars),
        at,
        current.botId,
      );
    const alertKey = `autopause:${signature}`;
    const shouldAlert = newlyAutoPaused && !this.isDedupeSuppressed(current.botId, alertKey, at);
    if (shouldAlert) {
      this.recordDedupe(
        current.botId,
        alertKey,
        HEARTBEAT_LIMITS.failureAlertCooldownMs / 60_000,
        at,
      );
    }
    return { autoPaused, signature, shouldAlert };
  }
}
