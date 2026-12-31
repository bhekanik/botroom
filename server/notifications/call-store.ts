import { timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CallEndReasonValue,
  CallRecordValue,
  CallStatusValue,
  CallTriggerValue,
} from '../../contracts/index.ts';
import { CALL_OMITTED_MARKER, keepCallEnds } from '../voice/index.ts';

export const CALL_RINGING_DEADLINE_MS = 20_000;
export const CALL_RING_TIMEOUT_MS = 45_000;
export const CALL_FUSE_MAX = 4;
export const CALL_FUSE_WINDOW_MS = 60 * 60_000;
export const CALL_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const CALL_TRANSCRIPT_MAX_TURNS = 200;
export const CALL_TRANSCRIPT_MAX_CHARS = 64_000;

export type CallTranscriptTurn = {
  role: 'user' | 'assistant';
  text: string;
  at: number;
};

export type CallRow = {
  id: string;
  account: string;
  botId: string;
  botName: string;
  chatId: string;
  trigger: CallTriggerValue;
  target: string;
  status: CallStatusValue;
  endReason: CallEndReasonValue | null;
  answeredDevice: string | null;
  reason: string | null;
  createdAt: number;
  ringingAt: number | null;
  answeredAt: number | null;
  endedAt: number | null;
  ringSecret?: string | null;
  transcriptJson?: string | null;
  engine?: string | null;
};

export function parseCallTranscript(raw: string | null | undefined): CallTranscriptTurn[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const turns: CallTranscriptTurn[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const text = typeof entry.text === 'string' ? entry.text.trim() : '';
      if (!text) continue;
      turns.push({
        role: entry.role === 'user' ? 'user' : 'assistant',
        text,
        at: typeof entry.at === 'number' && Number.isFinite(entry.at) ? Math.floor(entry.at) : 0,
      });
    }
    return turns;
  } catch {
    return [];
  }
}

export const toCallRecord = (row: CallRow): CallRecordValue => {
  const turns = parseCallTranscript(row.transcriptJson);
  const durationSec =
    row.answeredAt !== null && row.endedAt !== null && row.endedAt >= row.answeredAt
      ? Math.max(1, Math.round((row.endedAt - row.answeredAt) / 1000))
      : null;
  return {
    id: row.id,
    botId: row.botId,
    botName: row.botName,
    chatId: row.chatId,
    trigger: row.trigger,
    target: row.target,
    status: row.status,
    endReason: row.endReason,
    answeredDevice: row.answeredDevice,
    reason: row.reason,
    createdAt: row.createdAt,
    ringingAt: row.ringingAt,
    answeredAt: row.answeredAt,
    endedAt: row.endedAt,
    engine: row.engine ?? null,
    durationSec,
    turnCount: turns.length,
    hasTranscript: turns.length > 0,
  };
};

export function migrateCallTables(db: DatabaseSync, now: number) {
  db.exec(`CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    account TEXT NOT NULL,
    botId TEXT NOT NULL,
    botName TEXT NOT NULL,
    chatId TEXT NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('request_done','request_needs_you','bot_needs_you','urgent','schedule','user_call')),
    target TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','ringing','answered','ended')),
    endReason TEXT CHECK (endReason IN ('declined','no_answer','push_undelivered','answered_elsewhere','completed','failed','server_restart','calls_off','fuse')),
    answeredDevice TEXT,
    reason TEXT,
    createdAt INTEGER NOT NULL,
    ringingAt INTEGER,
    answeredAt INTEGER,
    endedAt INTEGER,
    UNIQUE (account, trigger, target)
  );
  CREATE INDEX IF NOT EXISTS calls_account_status ON calls(account, status);
  CREATE TABLE IF NOT EXISTS call_accounts (
    account TEXT PRIMARY KEY,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS call_bots (
    account TEXT NOT NULL,
    botId TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    PRIMARY KEY (account, botId)
  );`);
  const hasBots = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bots'")
    .get();
  if (hasBots) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS call_bots_delete AFTER DELETE ON bots
      BEGIN DELETE FROM call_bots WHERE botId=OLD.id; DELETE FROM calls WHERE botId=OLD.id; END;`);
  }
  db.prepare(
    "UPDATE calls SET status='ended', endReason='server_restart', endedAt=? WHERE status IN ('queued','ringing','answered')",
  ).run(now);
  const cols = (db.prepare('PRAGMA table_info(calls)').all() as { name: string }[]).map(
    (c) => c.name,
  );
  if (!cols.includes('ringSecret')) db.exec('ALTER TABLE calls ADD COLUMN ringSecret TEXT');
  if (!cols.includes('transcriptJson')) db.exec('ALTER TABLE calls ADD COLUMN transcriptJson TEXT');
  if (!cols.includes('engine')) db.exec('ALTER TABLE calls ADD COLUMN engine TEXT');
  db.prepare("DELETE FROM calls WHERE status='ended' AND endedAt<?").run(now - CALL_RETENTION_MS);
}

export function serializeCallTranscript(turns: CallTranscriptTurn[]): string | null {
  const clean: CallTranscriptTurn[] = [];
  for (const turn of turns) {
    const text = turn.text.trim();
    if (!text) continue;
    clean.push({
      role: turn.role === 'user' ? 'user' : 'assistant',
      text: text.slice(0, 2000),
      at: Number.isFinite(turn.at) ? Math.floor(turn.at) : Date.now(),
    });
  }
  if (clean.length === 0) return null;
  const { opening, closing, omitted } = keepCallEnds(clean, (turn) => turn.text.length, {
    maxChars: CALL_TRANSCRIPT_MAX_CHARS,
    maxTurns: CALL_TRANSCRIPT_MAX_TURNS - 1,
  });
  if (omitted === 0) return JSON.stringify(opening);
  const marker: CallTranscriptTurn = {
    role: 'assistant',
    text: CALL_OMITTED_MARKER,
    at: opening.at(-1)?.at ?? closing[0]?.at ?? Date.now(),
  };
  return JSON.stringify([...opening, marker, ...closing]);
}

export type SaveCallTranscriptInput = {
  account: string;
  callId?: string | null;
  botId: string;
  botName: string;
  chatId: string;
  engine: string;
  startedAt: number;
  endedAt?: number;
  turns: CallTranscriptTurn[];
  inProgress?: boolean;
};

const pruneEndedCalls = (db: DatabaseSync, now: number) =>
  db.prepare("DELETE FROM calls WHERE status='ended' AND endedAt<?").run(now - CALL_RETENTION_MS);

export function saveCallTranscriptRow(
  db: DatabaseSync,
  input: SaveCallTranscriptInput & { id: string; endedAt: number },
): string {
  const transcriptJson = serializeCallTranscript(input.turns);
  const engine = input.engine.trim().slice(0, 64) || null;
  const endReason: CallEndReasonValue = input.inProgress ? 'failed' : 'completed';
  if (input.callId) {
    const updated = db
      .prepare(
        `UPDATE calls SET transcriptJson=?1, engine=?2,
           endReason=CASE WHEN target='voice:' || id THEN ?3 ELSE endReason END,
           endedAt=CASE WHEN target='voice:' || id THEN ?4 ELSE endedAt END
         WHERE id=?5 AND account=?6`,
      )
      .run(transcriptJson, engine, endReason, input.endedAt, input.callId, input.account);
    if (updated.changes === 1) {
      if (!input.inProgress) pruneEndedCalls(db, input.endedAt);
      return input.callId;
    }
  }
  if (!transcriptJson) return input.callId ?? input.id;
  db.prepare(
    `INSERT INTO calls (id, account, botId, botName, chatId, trigger, target, status, endReason, createdAt, answeredAt, endedAt, transcriptJson, engine)
     VALUES (?,?,?,?,?, 'user_call', ?, 'ended', ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.account,
    input.botId,
    input.botName,
    input.chatId,
    `voice:${input.id}`,
    endReason,
    input.startedAt,
    input.startedAt,
    input.endedAt,
    transcriptJson,
    engine,
  );
  if (!input.inProgress) pruneEndedCalls(db, input.endedAt);
  return input.id;
}

export function readCallById(db: DatabaseSync, callId: string): CallRow | undefined {
  return db.prepare('SELECT * FROM calls WHERE id=?').get(callId) as CallRow | undefined;
}

export function finishCallRow(
  db: DatabaseSync,
  account: string,
  callId: string,
  reason: CallEndReasonValue,
  now: number,
): boolean {
  return (
    db
      .prepare(
        "UPDATE calls SET status='ended', endReason=?, endedAt=? WHERE id=? AND account=? AND status<>'ended'",
      )
      .run(reason, now, callId, account).changes === 1
  );
}

export function matchesRingSecret(expected: string | null | undefined, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function recentBotCallRows(
  db: DatabaseSync,
  account: string,
  botId: string,
  limit = 10,
): CallRow[] {
  return db
    .prepare('SELECT * FROM calls WHERE account=? AND botId=? ORDER BY createdAt DESC LIMIT ?')
    .all(account, botId, limit) as CallRow[];
}

export function readCallRow(
  db: DatabaseSync,
  account: string,
  callId: string,
): CallRow | undefined {
  return db.prepare('SELECT * FROM calls WHERE id=? AND account=?').get(callId, account) as
    | CallRow
    | undefined;
}

export function activeCallRow(db: DatabaseSync, account: string): CallRow | undefined {
  return db
    .prepare(
      "SELECT * FROM calls WHERE account=? AND status IN ('ringing','answered') ORDER BY createdAt DESC LIMIT 1",
    )
    .get(account) as CallRow | undefined;
}

export function hasLiveCallRow(
  db: DatabaseSync,
  account: string,
  excludeId?: string | null,
): boolean {
  const row = excludeId
    ? db
        .prepare(
          "SELECT 1 FROM calls WHERE account=? AND status IN ('ringing','answered') AND id<>? LIMIT 1",
        )
        .get(account, excludeId)
    : db
        .prepare("SELECT 1 FROM calls WHERE account=? AND status IN ('ringing','answered') LIMIT 1")
        .get(account);
  return Boolean(row);
}

export function recentRingCount(db: DatabaseSync, account: string, since: number): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM calls WHERE account=? AND trigger<>'user_call' AND createdAt>=? AND (status IN ('ringing','answered') OR endReason IN ('declined','no_answer','push_undelivered','answered_elsewhere','completed','failed'))",
    )
    .get(account, since) as { count: number };
  return row.count;
}

export const CALL_REASON_MAX = 4_000;

export function trimCallReason(reason: string | null | undefined): string | null {
  const trimmed = reason?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= CALL_REASON_MAX) return trimmed;
  const slice = trimmed.slice(0, CALL_REASON_MAX);
  const floor = Math.floor(CALL_REASON_MAX * 0.6);
  const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(' '));
  return (cut >= floor ? slice.slice(0, cut) : slice).trimEnd();
}

export function insertQueuedCall(
  db: DatabaseSync,
  input: {
    id: string;
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    trigger: CallTriggerValue;
    target: string;
    reason?: string | null;
    createdAt: number;
  },
) {
  db.prepare(
    `INSERT INTO calls (id, account, botId, botName, chatId, trigger, target, status, reason, createdAt)
     VALUES (?,?,?,?,?,?,?,'queued',?,?)`,
  ).run(
    input.id,
    input.account,
    input.botId,
    input.botName.slice(0, 60),
    input.chatId,
    input.trigger,
    input.target,
    trimCallReason(input.reason),
    input.createdAt,
  );
}
