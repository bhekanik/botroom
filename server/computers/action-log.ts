import type { DatabaseSync } from 'node:sqlite';
import type { ComputerAction } from '../../workers/protocol/computer-actions.ts';

export const ACTION_DECISIONS = ['allowed', 'asked', 'denied', 'waited'] as const;
export const ACTION_OUTCOMES = ['ok', 'failed', 'unavailable', 'unknown'] as const;
export type ActionDecision = (typeof ACTION_DECISIONS)[number];
export type ActionOutcome = (typeof ACTION_OUTCOMES)[number];

export type ActionStep = {
  op: string;
  host: string | null;
  url: string | null;
  target: string | null;
};
export type ActionLogOpen = {
  computerId: string;
  botId: string | null;
  jobId: string;
  hostId: string | null;
  profile: string;
  revision: number;
  actor: string;
  step: ActionStep;
  decision: ActionDecision;
  reason: string | null;
  at?: number;
};
export type ActionLogClose = { outcome: ActionOutcome; reason?: string | null };
export type ActionLogRow = {
  id: number;
  createdAt: number;
  endedAt: number | null;
  botId: string | null;
  jobId: string;
  rootId: string | null;
  chatId: string | null;
  computerId: string;
  hostId: string | null;
  profile: string;
  actor: string;
  op: string;
  host: string | null;
  url: string | null;
  target: string | null;
  decision: ActionDecision;
  reason: string | null;
  outcome: ActionOutcome;
  revision: number;
};

const URL_MAX = 2048;
const TARGET_MAX = 200;
const REASON_MAX = 80;
const cut = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

export function initializeActionLog(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS computer_action_log (
      id INTEGER PRIMARY KEY, createdAt INTEGER NOT NULL, endedAt INTEGER,
      botId TEXT, jobId TEXT NOT NULL, rootId TEXT, chatId TEXT,
      computerId TEXT NOT NULL, hostId TEXT, profile TEXT NOT NULL, actor TEXT NOT NULL,
      op TEXT NOT NULL, host TEXT, url TEXT, target TEXT,
      decision TEXT NOT NULL, reason TEXT, outcome TEXT NOT NULL DEFAULT 'unknown', revision INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS computer_action_log_bot ON computer_action_log(botId, id);
    DROP INDEX IF EXISTS computer_action_log_once;`);
}

function page(value: string): { host: string; url: string } | null {
  try {
    const url = new URL(value);
    if (!url.hostname) return null;
    url.username = '';
    url.password = '';
    url.hash = '';
    return { host: url.hostname, url: cut(url.href, URL_MAX) };
  } catch {
    return null;
  }
}

export function describeAction(action: ComputerAction): ActionStep {
  const none = { host: null, url: null, target: null };
  switch (action.type) {
    case 'screenshot':
    case 'type':
    case 'press':
    case 'shell':
    case 'scroll':
      return { op: action.type, ...none };
    case 'click':
      return { op: 'click', ...none, target: `${action.x},${action.y}` };
    case 'browse': {
      const op = `browse.${action.op}`;
      switch (action.op) {
        case 'open':
          return { op, ...none, ...page(action.url) };
        case 'read':
        case 'back':
          return { op, ...none };
        case 'click':
        case 'fill': {
          const rawTarget =
            action.op === 'fill' && Array.isArray(action.fields) && action.fields.length
              ? action.fields.map((entry) => entry.target).join(', ')
              : (action.target ?? '');
          return {
            op,
            ...none,
            ...(action.expect ? page(action.expect.url) : null),
            target: cut(rawTarget, TARGET_MAX),
          };
        }
        case 'secret_fill':
          return {
            op,
            ...none,
            target: cut(`${action.credential} · ${action.target}`, TARGET_MAX),
          };
        case 'locate':
          return { op, ...none, target: cut(action.target, TARGET_MAX) };
      }
    }
  }
}

export function openActionLog(db: DatabaseSync, event: ActionLogOpen, at: number): number {
  const binding = db
    .prepare('SELECT chatId, rootId FROM cloud_bindings WHERE id=?')
    .get(event.jobId) as { chatId: string; rootId: string } | undefined;
  const result = db
    .prepare(
      `INSERT INTO computer_action_log(createdAt, botId, jobId, rootId, chatId, computerId, hostId, profile, actor,
        op, host, url, target, decision, reason, outcome, revision)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      event.at ?? at,
      event.botId,
      event.jobId,
      binding?.rootId ?? null,
      binding?.chatId ?? null,
      event.computerId,
      event.hostId,
      event.profile,
      event.actor,
      event.step.op,
      event.step.host,
      event.step.url,
      event.step.target,
      event.decision,
      event.reason ? cut(event.reason, REASON_MAX) : null,
      'unknown',
      event.revision,
    );
  return Number(result.lastInsertRowid);
}

export function closeActionLog(
  db: DatabaseSync,
  id: number,
  { outcome, reason = null }: ActionLogClose,
  at: number,
): void {
  db.prepare(
    'UPDATE computer_action_log SET outcome=?, endedAt=?, reason=COALESCE(?, reason) WHERE id=?',
  ).run(outcome, at, reason ? cut(reason, REASON_MAX) : null, id);
}

export function recentActions(db: DatabaseSync, botId: string, limit = 20): ActionLogRow[] {
  return db
    .prepare('SELECT * FROM computer_action_log WHERE botId=? ORDER BY id DESC LIMIT ?')
    .all(botId, Math.max(1, Math.min(100, Math.trunc(limit)))) as ActionLogRow[];
}

export function crossingActions(
  db: DatabaseSync,
  botIds: readonly string[],
  limit = 100,
): ActionLogRow[] {
  if (!botIds.length) return [];
  return db
    .prepare(
      `SELECT * FROM computer_action_log WHERE decision<>'allowed' AND botId IN (${botIds.map(() => '?').join(',')})
        ORDER BY id DESC LIMIT ?`,
    )
    .all(...botIds, limit) as ActionLogRow[];
}

export function actionView(row: ActionLogRow) {
  const { createdAt, rootId: _root, chatId: _chat, ...rest } = row;
  return { ...rest, at: createdAt };
}
