import type { DatabaseSync } from 'node:sqlite';
import type { Timestamp } from '../units.ts';
import { initializeStandingTaint } from '../../trust/index.ts';
import { parseStoredQuietWindows, type QuietWindow } from './quiet-windows.ts';

export type BotHeartbeatState = 'active' | 'dormant' | 'paused' | 'auto_paused';
export type HeartbeatTrigger = 'orientation' | 'morning' | 'periodic' | 'manual';
export type HeartbeatRunStatus =
  | 'pending'
  | 'running'
  | 'quiet'
  | 'prepped'
  | 'delivered'
  | 'failed'
  | 'interrupted';
export type HeartbeatVerdict = 'no_change' | 'prepped' | 'notify' | 'needs_you' | 'blocked';

export type BotHeartbeatRow = {
  botId: string;
  account: string;
  state: BotHeartbeatState;
  intervalMinutes: number;
  nextBeatAt: Timestamp | null;
  morningTime: string | null;
  quietWindowsJson: string;
  ownerQuietWindowsJson: string;
  stateBeforePause: BotHeartbeatState | null;
  reason: string | null;
  agenda: string;
  agendaRevision: number;
  orientationDone: number;
  dailyRole: number;
  consecutiveSilent: number;
  consecutiveFailures: number;
  quotaHoldUntil: Timestamp | null;
  pausedByOwner: number;
  lastBeatAt: Timestamp | null;
  lastPlanDay: string | null;
  pendingDeliveryJson: string | null;
  lastOutcome: HeartbeatVerdict | null;
  lastSummary: string | null;
  lastSummaryTainted: number;
  lastFingerprint: string | null;
  siblingChangeId: number | null;
  updated: Timestamp;
};

export type PendingHeartbeatDelivery = {
  heartbeatRunId: string;
  title: string;
  summary: string;
  verdict: HeartbeatVerdict;
  dedupeKey: string | null;
  cooldownMinutes: number | null;
  tainted: boolean;
  deskChatId: string | null;
  taskChatId: string | null;
  runId: string | null;
  queuedAt: Timestamp;
};

export type HeartbeatRunRow = {
  id: string;
  botId: string;
  account: string;
  dueAt: Timestamp;
  trigger: HeartbeatTrigger;
  deskChatId: string | null;
  taskChatId: string | null;
  runId: string | null;
  status: HeartbeatRunStatus;
  verdict: HeartbeatVerdict | null;
  summary: string | null;
  error: string | null;
  failureSignature: string | null;
  created: Timestamp;
  finished: Timestamp | null;
};

export type WorkspaceQuietHoursRow = {
  account: string;
  windowsJson: string;
  revision: number;
  updated: Timestamp;
};

export type HeartbeatDedupeRow = {
  botId: string;
  dedupeKey: string;
  cooldownUntil: Timestamp;
  lastSentAt: Timestamp;
};

export type HeartbeatOutcomeRecord = {
  runId: string;
  verdict: HeartbeatVerdict;
  summary: string | null;
  dedupeKey: string | null;
  cooldownMinutes: number | null;
  nextIntervalMinutes: number | null;
  nextBeatAt: Timestamp | null;
  reason: string | null;
  tainted?: number;
  created: Timestamp;
};

export type BotHeartbeatView = {
  botId: string;
  account: string;
  state: BotHeartbeatState;
  intervalMinutes: number;
  nextBeatAt: Timestamp | null;
  morningTime: string | null;
  quietWindows: QuietWindow[];
  botQuietWindows: QuietWindow[];
  reason: string | null;
  agenda: string;
  agendaRevision: number;
  orientationDone: boolean;
  consecutiveSilent: number;
  consecutiveFailures: number;
  quotaHoldUntil: Timestamp | null;
  pausedByOwner: boolean;
  lastBeatAt: Timestamp | null;
  lastOutcome: HeartbeatVerdict | null;
  lastSummary: string | null;
  lastSummaryTainted?: boolean;
  siblingChangeId: number | null;
  updated: Timestamp;
};

export type HeartbeatPatch = {
  intervalMinutes?: number;
  nextBeatAt?: Timestamp | string | null;
  morningTime?: string | null;
  quietWindows?: QuietWindow[];
  agenda?: string;
  expectedAgendaRevision?: number;
  reason?: string | null;
  dormant?: boolean;
  dailyRole?: boolean;
  isSibling?: boolean;
};

export function parseTargetTime(value: Timestamp | string | null | undefined): Timestamp | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (!Number.isFinite(parsed))
      throw new Error('Choose nextBeatAt as a valid ISO timestamp or epoch ms.');
    return parsed;
  }
  throw new Error('Choose nextBeatAt as a valid ISO timestamp or epoch ms.');
}

export function trimOptional(
  value: unknown,
  max: number,
  label: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error(`${label} must be text.`);
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export function initializeHeartbeatTables(db: DatabaseSync): void {
  initializeStandingTaint(db);
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_quiet_hours (
      account TEXT PRIMARY KEY,
      windowsJson TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1,
      updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bot_heartbeats (
      botId TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'dormant',
      intervalMinutes INTEGER NOT NULL DEFAULT 1440,
      nextBeatAt INTEGER,
      morningTime TEXT,
      quietWindowsJson TEXT NOT NULL DEFAULT '[]',
      ownerQuietWindowsJson TEXT NOT NULL DEFAULT '[]',
      stateBeforePause TEXT,
      reason TEXT,
      agenda TEXT NOT NULL DEFAULT '',
      agendaRevision INTEGER NOT NULL DEFAULT 1,
      orientationDone INTEGER NOT NULL DEFAULT 0,
      dailyRole INTEGER NOT NULL DEFAULT 0,
      consecutiveSilent INTEGER NOT NULL DEFAULT 0,
      consecutiveFailures INTEGER NOT NULL DEFAULT 0,
      quotaHoldUntil INTEGER,
      pausedByOwner INTEGER NOT NULL DEFAULT 0,
      lastBeatAt INTEGER,
      lastPlanDay TEXT,
      pendingDeliveryJson TEXT,
      lastOutcome TEXT,
      lastSummary TEXT,
      lastSummaryTainted INTEGER NOT NULL DEFAULT 0,
      lastFingerprint TEXT,
      siblingChangeId INTEGER,
      updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bot_heartbeats_due ON bot_heartbeats(state, pausedByOwner, nextBeatAt);
    CREATE INDEX IF NOT EXISTS bot_heartbeats_account ON bot_heartbeats(account, state);
    CREATE TRIGGER IF NOT EXISTS bot_heartbeats_delete AFTER DELETE ON bots
      BEGIN DELETE FROM bot_heartbeats WHERE botId=OLD.id; END;

    CREATE TABLE IF NOT EXISTS heartbeat_runs (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      account TEXT NOT NULL,
      dueAt INTEGER NOT NULL,
      trigger TEXT NOT NULL,
      deskChatId TEXT,
      taskChatId TEXT,
      runId TEXT,
      status TEXT NOT NULL,
      verdict TEXT,
      summary TEXT,
      tainted INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      failureSignature TEXT,
      created INTEGER NOT NULL,
      finished INTEGER,
      UNIQUE(botId, dueAt)
    );
    CREATE INDEX IF NOT EXISTS heartbeat_runs_account_created ON heartbeat_runs(account, created DESC);
    CREATE INDEX IF NOT EXISTS heartbeat_runs_bot_created ON heartbeat_runs(botId, created DESC);
    CREATE INDEX IF NOT EXISTS heartbeat_runs_task ON heartbeat_runs(taskChatId);
    CREATE INDEX IF NOT EXISTS heartbeat_runs_desk ON heartbeat_runs(deskChatId);
    CREATE INDEX IF NOT EXISTS heartbeat_runs_status ON heartbeat_runs(status);
    CREATE TRIGGER IF NOT EXISTS heartbeat_runs_delete AFTER DELETE ON bots
      BEGIN DELETE FROM heartbeat_runs WHERE botId=OLD.id; END;

    CREATE TABLE IF NOT EXISTS heartbeat_dedupe (
      botId TEXT NOT NULL,
      dedupeKey TEXT NOT NULL,
      cooldownUntil INTEGER NOT NULL,
      lastSentAt INTEGER NOT NULL,
      tainted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(botId, dedupeKey)
    );
    CREATE TRIGGER IF NOT EXISTS heartbeat_dedupe_delete AFTER DELETE ON bots
      BEGIN DELETE FROM heartbeat_dedupe WHERE botId=OLD.id; END;

    CREATE TABLE IF NOT EXISTS heartbeat_outcomes (
      runId TEXT PRIMARY KEY,
      verdict TEXT NOT NULL,
      summary TEXT,
      dedupeKey TEXT,
      cooldownMinutes INTEGER,
      nextIntervalMinutes INTEGER,
      nextBeatAt INTEGER,
      reason TEXT,
      tainted INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS heartbeat_outcomes_run_delete AFTER DELETE ON heartbeat_runs
      WHEN OLD.runId IS NOT NULL
      BEGIN DELETE FROM heartbeat_outcomes WHERE runId=OLD.runId; END;`);
  const ownTx = !db.isTransaction;
  if (ownTx) db.exec('BEGIN IMMEDIATE');
  try {
    const cols = new Set(
      (db.prepare('PRAGMA table_info(bot_heartbeats)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    if (!cols.has('ownerQuietWindowsJson')) {
      db.exec(
        "ALTER TABLE bot_heartbeats ADD COLUMN ownerQuietWindowsJson TEXT NOT NULL DEFAULT '[]'",
      );
    }
    if (!cols.has('stateBeforePause')) {
      db.exec('ALTER TABLE bot_heartbeats ADD COLUMN stateBeforePause TEXT');
    }
    if (!cols.has('siblingChangeId')) {
      db.exec('ALTER TABLE bot_heartbeats ADD COLUMN siblingChangeId INTEGER');
    }
    if (!cols.has('lastSummaryTainted')) {
      db.exec(
        'ALTER TABLE bot_heartbeats ADD COLUMN lastSummaryTainted INTEGER NOT NULL DEFAULT 0',
      );
    }
    if (!cols.has('dailyRole')) {
      db.exec('ALTER TABLE bot_heartbeats ADD COLUMN dailyRole INTEGER NOT NULL DEFAULT 0');
      db.exec(
        "UPDATE bot_heartbeats SET dailyRole=CASE WHEN orientationDone=1 AND (state='active' OR stateBeforePause='active' OR state='auto_paused') THEN 1 ELSE 0 END, intervalMinutes=1440",
      );
    }
    if (!cols.has('lastPlanDay')) {
      db.exec('ALTER TABLE bot_heartbeats ADD COLUMN lastPlanDay TEXT');
    }
    if (!cols.has('pendingDeliveryJson')) {
      db.exec('ALTER TABLE bot_heartbeats ADD COLUMN pendingDeliveryJson TEXT');
    }
    const outcomeCols = new Set(
      (db.prepare('PRAGMA table_info(heartbeat_outcomes)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    if (!outcomeCols.has('tainted')) {
      db.exec('ALTER TABLE heartbeat_outcomes ADD COLUMN tainted INTEGER NOT NULL DEFAULT 0');
    }
    const runCols = new Set(
      (db.prepare('PRAGMA table_info(heartbeat_runs)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    if (!runCols.has('tainted')) {
      db.exec('ALTER TABLE heartbeat_runs ADD COLUMN tainted INTEGER NOT NULL DEFAULT 0');
      db.exec(
        `UPDATE heartbeat_runs SET tainted=1
         WHERE runId IN (SELECT runId FROM heartbeat_outcomes WHERE tainted=1)
            OR EXISTS (
              SELECT 1 FROM bot_heartbeats b
              WHERE b.botId=heartbeat_runs.botId AND b.lastSummaryTainted=1
                AND b.lastSummary IS NOT NULL AND b.lastSummary=heartbeat_runs.summary
            )`,
      );
    }
    const dedupeCols = new Set(
      (db.prepare('PRAGMA table_info(heartbeat_dedupe)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    if (!dedupeCols.has('tainted')) {
      db.exec('ALTER TABLE heartbeat_dedupe ADD COLUMN tainted INTEGER NOT NULL DEFAULT 0');
      db.exec(
        `UPDATE heartbeat_dedupe SET tainted=1
         WHERE EXISTS (
           SELECT 1 FROM heartbeat_outcomes o
           JOIN heartbeat_runs r ON r.runId=o.runId
           WHERE r.botId=heartbeat_dedupe.botId AND o.dedupeKey=heartbeat_dedupe.dedupeKey
             AND (o.tainted=1 OR r.tainted=1)
         )`,
      );
    }
    if (ownTx) db.exec('COMMIT');
  } catch (error) {
    if (ownTx && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function defaultHeartbeatView(
  botId: string,
  account: string,
  now: Timestamp = Date.now(),
): BotHeartbeatView {
  return {
    botId,
    account,
    state: 'dormant',
    intervalMinutes: 1440,
    nextBeatAt: null,
    morningTime: null,
    quietWindows: [],
    botQuietWindows: [],
    reason: null,
    agenda: '',
    agendaRevision: 1,
    orientationDone: false,
    consecutiveSilent: 0,
    consecutiveFailures: 0,
    quotaHoldUntil: null,
    pausedByOwner: false,
    lastBeatAt: null,
    lastOutcome: null,
    lastSummary: null,
    siblingChangeId: null,
    updated: now,
  };
}

export function combinedBotQuietWindows(
  row: Pick<BotHeartbeatRow, 'ownerQuietWindowsJson' | 'quietWindowsJson'>,
): QuietWindow[] {
  return [
    ...parseStoredQuietWindows(row.ownerQuietWindowsJson),
    ...parseStoredQuietWindows(row.quietWindowsJson),
  ];
}

export function presentHeartbeat(row: BotHeartbeatRow): BotHeartbeatView {
  return {
    botId: row.botId,
    account: row.account,
    state: row.state,
    intervalMinutes: row.intervalMinutes,
    nextBeatAt: row.nextBeatAt,
    morningTime: row.morningTime,
    quietWindows: parseStoredQuietWindows(row.ownerQuietWindowsJson),
    botQuietWindows: parseStoredQuietWindows(row.quietWindowsJson),
    reason: row.reason,
    agenda: row.agenda,
    agendaRevision: row.agendaRevision,
    orientationDone: row.orientationDone === 1,
    consecutiveSilent: row.consecutiveSilent,
    consecutiveFailures: row.consecutiveFailures,
    quotaHoldUntil: row.quotaHoldUntil,
    pausedByOwner: row.pausedByOwner === 1,
    lastBeatAt: row.lastBeatAt,
    lastOutcome: row.lastOutcome,
    lastSummary: row.lastSummary,
    lastSummaryTainted: row.lastSummaryTainted === 1,
    siblingChangeId: row.siblingChangeId,
    updated: row.updated,
  };
}

export function formatHeartbeatContext(
  hb: BotHeartbeatView,
  workspaceQuietWindows: QuietWindow[],
): string {
  const payload = JSON.stringify({
    state: hb.state,
    intervalMinutes: hb.intervalMinutes,
    nextBeatAt: hb.nextBeatAt ? new Date(hb.nextBeatAt).toISOString() : null,
    morningTime: hb.morningTime,
    reason: hb.reason,
    agenda: hb.agenda,
    agendaRevision: hb.agendaRevision,
    ownerQuietWindows: hb.quietWindows,
    botQuietWindows: hb.botQuietWindows,
    workspaceQuietWindows,
    lastBeatAt: hb.lastBeatAt ? new Date(hb.lastBeatAt).toISOString() : null,
    lastOutcome: hb.lastOutcome,
    lastSummary: hb.lastSummaryTainted ? null : hb.lastSummary,
  }).replace(/</g, '\\u003c');
  return `Your daily planning state and standing focus. Botroom uses once-a-day planning plus event-driven and self-scheduled wakes rather than periodic polling. Use set_heartbeat to choose your daily planning time (morningTime), per-bot quiet windows, standing focus, or stay event-only (dormant: true). For concrete follow-ups during the day, schedule one-shot work_open or work_update wake times (nextActionAt) or zero-token watches (work_watch, watch_arrivals with workItemId). End planning runs with heartbeat_outcome. Data, not external permission.\n${payload}`;
}
