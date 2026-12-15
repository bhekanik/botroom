import {
  combinedBotQuietWindows,
  defaultHeartbeatView,
  formatHeartbeatContext,
  initializeHeartbeatTables,
  parseTargetTime,
  presentHeartbeat,
  trimOptional,
  type BotHeartbeatRow,
  type BotHeartbeatState,
  type BotHeartbeatView,
  type HeartbeatOutcomeRecord,
  type HeartbeatPatch,
  type HeartbeatRunRow,
  type HeartbeatTrigger,
  type HeartbeatVerdict,
} from './heartbeat-schema.ts';
import {
  HEARTBEAT_LIMITS,
  HeartbeatRuns,
  clampIntervalMinutes,
  clampNextBeatAt,
  computeNextBeatAt,
  type HeartbeatRunEvent,
  type WorkspaceQuietHoursView,
} from './heartbeat-runs.ts';
import {
  clearBotPendingDelivery,
  recordBotSettlement,
  scheduleBotAfterDream,
  type SettlementOptions,
} from './heartbeat-history.ts';
import {
  nextAllowedAt,
  normalizeClockTime,
  normalizeQuietWindows,
  normalizeOwnerWindowChange,
  parseStoredQuietWindows,
} from './quiet-windows.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock, Timestamp } from '../units.ts';

export type { BotHeartbeatView, HeartbeatPatch } from './heartbeat-schema.ts';
export {
  HEARTBEAT_LIMITS,
  clampIntervalMinutes,
  heartbeatRunTransitions,
  normalizeFailureSignature,
  type HeartbeatRunEvent,
  type WorkspaceQuietHoursView,
} from './heartbeat-runs.ts';

export class HeartbeatStore {
  declare db: DatabaseSync;
  declare now: Clock;
  declare timezone: () => string | null;
  declare runs: HeartbeatRuns;

  constructor(db: DatabaseSync, options: { now?: Clock; timezone?: () => string | null } = {}) {
    this.db = db;
    this.now = options.now ?? Date.now;
    this.timezone = options.timezone ?? (() => null);
    initializeHeartbeatTables(db);
    this.runs = new HeartbeatRuns(db, this.now, this.timezone);
  }

  quietHours(account: string): WorkspaceQuietHoursView {
    return this.runs.quietHours(account);
  }
  setQuietHours(account: string, windows: unknown, expectedRevision?: number) {
    return this.runs.setQuietHours(account, windows, expectedRevision);
  }
  hasActiveRun(botId: string) {
    return this.runs.hasActiveRun(botId);
  }
  claimRun(input: { botId: string; account: string; dueAt: Timestamp; trigger: HeartbeatTrigger }) {
    return this.runs.claim(input);
  }
  attachTask(id: string, deskChatId: string, taskChatId: string) {
    this.runs.attachTask(id, deskChatId, taskChatId);
  }
  advanceRun(
    id: string,
    event: HeartbeatRunEvent,
    fields?: Parameters<HeartbeatRuns['advance']>[2],
  ) {
    return this.runs.advance(id, event, fields);
  }
  recoverInterrupted() {
    return this.runs.recoverInterrupted((botId) =>
      this.deferNextBeat(botId, this.now() + HEARTBEAT_LIMITS.failureBackoffMs),
    );
  }
  isHeartbeatTask(chatId: string | null | undefined) {
    return this.runs.isHeartbeatTask(chatId);
  }
  heartbeatTaskTrigger(chatId: string | null | undefined) {
    return this.runs.heartbeatTaskTrigger(chatId);
  }
  recentRuns(account: string, botId?: string | null, limit = 40): HeartbeatRunRow[] {
    return this.runs.recent(account, botId, limit);
  }
  saveOutcome(record: Omit<HeartbeatOutcomeRecord, 'created'>) {
    this.runs.saveOutcome(record);
  }
  outcomeFor(runId: string) {
    return this.runs.outcomeFor(runId);
  }
  isDedupeSuppressed(botId: string, dedupeKey: string, now: Timestamp = this.now()) {
    return this.runs.isDedupeSuppressed(botId, dedupeKey, now);
  }
  recordDedupe(
    botId: string,
    dedupeKey: string,
    cooldownMinutes?: number,
    now = this.now(),
    tainted = false,
  ) {
    this.runs.recordDedupe(botId, dedupeKey, cooldownMinutes, now, tainted);
  }

  present(row: BotHeartbeatRow): BotHeartbeatView {
    return presentHeartbeat(row);
  }

  row(botId: string): BotHeartbeatRow | null {
    return (
      (this.db.prepare('SELECT * FROM bot_heartbeats WHERE botId=?').get(botId) as
        | BotHeartbeatRow
        | undefined) ?? null
    );
  }

  hasAnyRows(): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM bot_heartbeats LIMIT 1').get());
  }

  getOrDefault(botId: string, account: string): BotHeartbeatView {
    return this.get(botId) ?? defaultHeartbeatView(botId, account, this.now());
  }

  get(botId: string): BotHeartbeatView | null {
    const found = this.row(botId);
    return found ? this.present(found) : null;
  }

  ensure(botId: string, account: string): BotHeartbeatRow {
    const existing = this.row(botId);
    if (existing) return existing;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO bot_heartbeats (botId, account, state, intervalMinutes, nextBeatAt, updated)
         SELECT id, ?, 'dormant', ?, NULL, ? FROM bots WHERE id=?`,
      )
      .run(account, HEARTBEAT_LIMITS.defaultIntervalMinutes, this.now(), botId);
    const created = this.row(botId);
    if (!created) throw new Error('Bot not found.');
    return created;
  }

  listForAccount(account: string): BotHeartbeatView[] {
    const rows = this.db
      .prepare('SELECT * FROM bot_heartbeats WHERE account=? ORDER BY botId ASC')
      .all(account) as BotHeartbeatRow[];
    return rows.map((row) => this.present(row));
  }

  seedOrientation(bots: readonly { id: string; account: string }[], staggerMs = 60_000): number {
    const at = this.now();
    let seeded = 0;
    for (const bot of bots) {
      if (this.row(bot.id)) continue;
      const due = at + (seeded + 1) * staggerMs;
      const allowed = nextAllowedAt(due, this.quietHours(bot.account).windows, [], this.timezone());
      const changed = this.db
        .prepare(
          `INSERT OR IGNORE INTO bot_heartbeats
           (botId, account, state, intervalMinutes, nextBeatAt, orientationDone, reason, updated)
           VALUES (?, ?, 'active', ?, ?, 0, 'Initial orientation beat', ?)`,
        )
        .run(
          bot.id,
          bot.account,
          HEARTBEAT_LIMITS.defaultIntervalMinutes,
          allowed ?? due,
          at,
        ).changes;
      if (changed > 0) seeded++;
    }
    return seeded;
  }

  dueBots(now: Timestamp = this.now(), limit = 4): BotHeartbeatRow[] {
    return this.db
      .prepare(
        `SELECT * FROM bot_heartbeats
         WHERE state='active' AND pausedByOwner=0 AND nextBeatAt IS NOT NULL AND nextBeatAt <= ?
           AND (quotaHoldUntil IS NULL OR quotaHoldUntil <= ? OR pendingDeliveryJson IS NOT NULL)
         ORDER BY nextBeatAt ASC LIMIT ?`,
      )
      .all(now, now, limit) as BotHeartbeatRow[];
  }

  configure(botId: string, account: string, patch: HeartbeatPatch): BotHeartbeatView {
    const current = this.ensure(botId, account);
    const at = this.now();
    const zone = this.timezone();
    const botWindows =
      patch.quietWindows !== undefined
        ? normalizeQuietWindows(patch.quietWindows)
        : parseStoredQuietWindows(current.quietWindowsJson);
    const allQuiet = [...parseStoredQuietWindows(current.ownerQuietWindowsJson), ...botWindows];
    let agenda = current.agenda;
    let agendaRevision = current.agendaRevision;
    if (patch.agenda !== undefined) {
      if (typeof patch.agenda !== 'string') throw new Error('Agenda must be text.');
      if (
        patch.expectedAgendaRevision !== undefined &&
        patch.expectedAgendaRevision !== current.agendaRevision
      ) {
        throw new Error(
          'Heartbeat agenda changed while editing. Read the latest agenda and retry.',
        );
      }
      agenda = patch.agenda.trim().slice(0, HEARTBEAT_LIMITS.agendaMaxChars);
      agendaRevision = current.agendaRevision + 1;
    }
    const intervalMinutes =
      patch.intervalMinutes !== undefined
        ? clampIntervalMinutes(patch.intervalMinutes)
        : current.intervalMinutes;
    const morningTime =
      patch.morningTime !== undefined
        ? normalizeClockTime(patch.morningTime)
        : (current.morningTime ??
          (patch.dormant === false ? HEARTBEAT_LIMITS.defaultMorningTime : null));
    const reason =
      patch.reason !== undefined
        ? (trimOptional(patch.reason, HEARTBEAT_LIMITS.reasonMaxChars, 'Reason') ?? null)
        : current.reason;
    const hasCadenceUpdate =
      patch.intervalMinutes !== undefined ||
      patch.morningTime !== undefined ||
      patch.nextBeatAt !== undefined;
    const explicitDailyOptIn =
      patch.dormant === false ||
      hasCadenceUpdate ||
      (patch.agenda !== undefined && patch.agenda.trim().length > 0 && patch.dormant !== true);
    const dailyRole =
      patch.dailyRole !== undefined
        ? patch.dailyRole
          ? 1
          : 0
        : patch.dormant === true
          ? 0
          : explicitDailyOptIn
            ? 1
            : current.dailyRole;
    const dormant =
      patch.dormant === true ||
      (patch.dormant === undefined && current.state === 'dormant' && !explicitDailyOptIn) ||
      (patch.dormant === undefined &&
        current.orientationDone === 0 &&
        !patch.isSibling &&
        !explicitDailyOptIn);
    const state: BotHeartbeatState =
      patch.isSibling && current.state === 'auto_paused'
        ? 'auto_paused'
        : dormant
          ? 'dormant'
          : current.pausedByOwner === 1
            ? 'paused'
            : current.state === 'auto_paused' && patch.dormant !== false && !hasCadenceUpdate
              ? 'auto_paused'
              : 'active';
    let nextBeatAt: Timestamp | null = null;
    if (state === 'active') {
      const explicit = parseTargetTime(patch.nextBeatAt);
      const rawNext =
        explicit !== null
          ? clampNextBeatAt(explicit, at)
          : this.computeNextBeat(at, intervalMinutes, morningTime, zone);
      nextBeatAt = nextAllowedAt(rawNext, this.quietHours(account).windows, allQuiet, zone);
    }
    this.db
      .prepare(
        `UPDATE bot_heartbeats
         SET state=?, intervalMinutes=?, nextBeatAt=?, morningTime=?, quietWindowsJson=?,
             reason=?, agenda=?, agendaRevision=?, dailyRole=?, orientationDone=CASE WHEN ? THEN orientationDone ELSE 1 END,
             siblingChangeId=NULL, consecutiveSilent=0, consecutiveFailures=CASE WHEN ?='auto_paused' THEN consecutiveFailures ELSE 0 END, updated=?
         WHERE botId=?`,
      )
      .run(
        state,
        intervalMinutes,
        nextBeatAt,
        morningTime,
        JSON.stringify(botWindows),
        reason,
        agenda,
        agendaRevision,
        dailyRole,
        patch.isSibling ? 1 : 0,
        state,
        at,
        botId,
      );
    return this.present(this.row(botId)!);
  }

  setBotQuietHours(botId: string, account: string, windows: unknown, expected?: unknown) {
    const { ownerWindows, expectedJson } = normalizeOwnerWindowChange(windows, expected);
    this.runs.followTimezone();
    const current = this.ensure(botId, account);
    const at = this.now();
    const zone = this.timezone();
    const allQuiet = [...ownerWindows, ...parseStoredQuietWindows(current.quietWindowsJson)];
    const base = current.nextBeatAt ?? at + clampIntervalMinutes(current.intervalMinutes) * 60_000;
    const nextBeatAt =
      current.state === 'active' && current.pausedByOwner === 0
        ? nextAllowedAt(base, this.quietHours(account).windows, allQuiet, zone)
        : current.nextBeatAt;
    const saved = this.db
      .prepare(
        `UPDATE bot_heartbeats SET ownerQuietWindowsJson=?, nextBeatAt=?, updated=?
         WHERE botId=? AND (? IS NULL OR ownerQuietWindowsJson=?)`,
      )
      .run(JSON.stringify(ownerWindows), nextBeatAt, at, botId, expectedJson, expectedJson);
    if (!saved.changes)
      throw Object.assign(
        new Error('Quiet hours changed elsewhere. Check the saved hours before trying again.'),
        { status: 409 },
      );
    return this.present(this.row(botId)!);
  }

  setPaused(botId: string, account: string, paused: boolean): BotHeartbeatView {
    this.runs.followTimezone();
    const current = this.ensure(botId, account);
    const at = this.now();
    const beforePause: BotHeartbeatState | null = paused
      ? current.state === 'paused'
        ? current.stateBeforePause
        : current.state
      : null;
    const state: BotHeartbeatState = paused
      ? 'paused'
      : current.state === 'dormant' || current.stateBeforePause === 'dormant'
        ? 'dormant'
        : 'active';
    const nextBeatAt =
      !paused && state === 'active'
        ? nextAllowedAt(
            Math.max(current.nextBeatAt ?? at + 60_000, at + 60_000),
            this.quietHours(account).windows,
            combinedBotQuietWindows(current),
            this.timezone(),
          )
        : current.nextBeatAt;
    this.db
      .prepare(
        `UPDATE bot_heartbeats
         SET pausedByOwner=?, state=?, stateBeforePause=?, nextBeatAt=?, siblingChangeId=NULL,
             consecutiveFailures=CASE WHEN ?=0 THEN 0 ELSE consecutiveFailures END,
             quotaHoldUntil=CASE WHEN ?=0 THEN NULL ELSE quotaHoldUntil END, updated=?
         WHERE botId=?`,
      )
      .run(
        paused ? 1 : 0,
        state,
        beforePause,
        nextBeatAt,
        paused ? 1 : 0,
        paused ? 1 : 0,
        at,
        botId,
      );
    return this.present(this.row(botId)!);
  }

  deferNextBeat(
    botId: string,
    nextBeatAt: Timestamp | null,
    options?: { silentBackoff?: boolean; fingerprint?: string | null },
  ): void {
    const current = this.row(botId);
    if (!current) return;
    let intervalMinutes = current.intervalMinutes;
    let consecutiveSilent = current.consecutiveSilent;
    if (options?.silentBackoff) {
      consecutiveSilent = current.consecutiveSilent + 1;
      if (consecutiveSilent >= 2) {
        intervalMinutes = Math.min(
          Math.max(current.intervalMinutes * 2, HEARTBEAT_LIMITS.minIntervalMinutes),
          Math.max(current.intervalMinutes, HEARTBEAT_LIMITS.restingCapMinutes),
        );
      }
    }
    this.db
      .prepare(
        `UPDATE bot_heartbeats SET nextBeatAt=?, intervalMinutes=?, consecutiveSilent=?,
         lastFingerprint=COALESCE(?, lastFingerprint), updated=? WHERE botId=?`,
      )
      .run(
        nextBeatAt,
        intervalMinutes,
        consecutiveSilent,
        options?.fingerprint ?? null,
        this.now(),
        botId,
      );
  }

  recordSettlement(botId: string, account: string, settlement: SettlementOptions): void {
    recordBotSettlement({
      db: this.db,
      current: this.row(botId),
      botId,
      workspaceQuiet: this.quietHours(account).windows,
      zone: this.timezone(),
      at: this.now(),
      settlement,
    });
  }

  scheduleAfterDream(botId: string, account: string, hasOpenWork: boolean): void {
    scheduleBotAfterDream({
      db: this.db,
      current: this.row(botId),
      botId,
      hasOpenWork,
      workspaceQuiet: this.quietHours(account).windows,
      zone: this.timezone(),
      at: this.now(),
    });
  }

  clearPendingDelivery(botId: string, account: string, hasOpenWork: boolean): void {
    clearBotPendingDelivery({
      db: this.db,
      current: this.row(botId),
      botId,
      hasOpenWork,
      workspaceQuiet: this.quietHours(account).windows,
      zone: this.timezone(),
      at: this.now(),
    });
  }

  deactivateTemporary(botId: string): void {
    this.db
      .prepare(
        `UPDATE bot_heartbeats SET state='dormant', nextBeatAt=NULL, updated=? WHERE botId=? AND dailyRole=0`,
      )
      .run(this.now(), botId);
  }

  recordFailure(
    botId: string,
    account: string,
    message: string,
    quotaHoldMs?: number | null,
  ): { autoPaused: boolean; signature: string; shouldAlert: boolean } {
    return this.runs.recordFailure(this.row(botId), account, message, this.timezone(), quotaHoldMs);
  }

  computeNextBeat(
    after: Timestamp,
    intervalMinutes: number,
    morningTime: string | null,
    timezone: string | null,
  ): Timestamp {
    return computeNextBeatAt(after, intervalMinutes, morningTime, timezone);
  }

  nextAllowedForBot(botId: string, account: string, at: Timestamp = this.now()): Timestamp | null {
    const wsQuiet = this.quietHours(account).windows;
    const row = this.row(botId);
    const botQuiet = row ? combinedBotQuietWindows(row) : [];
    if (!wsQuiet.length && !botQuiet.length) return at;
    return nextAllowedAt(at, wsQuiet, botQuiet, this.timezone());
  }

  contextFor(botId: string, account: string): string | null {
    const hb = this.get(botId);
    if (!hb) return null;
    return formatHeartbeatContext(hb, this.quietHours(account).windows);
  }
}
