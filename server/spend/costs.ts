import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { OWNER_KEY_USE } from './owner-key-use.ts';
import { promptTokens } from './prompt-tokens.ts';
import type { Micros, Timestamp, TokenCount } from './units.ts';

export const COST_SOURCES = Object.freeze([
  'subscription_model',
  'openrouter',
  'local_model',
  'custom_model',
  'native_agent',
  'cloud_computer',
  'worker_computer',
  'manual',
  'speech',
  'web_search',
]);
export const COST_KINDS = Object.freeze([
  'conversation',
  'compaction',
  'acknowledgement',
  'understanding',
  'dreaming',
  'attachment_reading',
  'native_session',
  'computer_time',
  'fixed',
  'transcription',
  'speech_synthesis',
  'search',
  'page_read',
]);
export const COST_PRICING = Object.freeze(['metered', 'included_in_subscription', 'free', 'fixed']);
export const COST_GROUPS = Object.freeze([
  'source',
  'kind',
  'resource',
  'botId',
  'chatId',
  'runId',
  'pricing',
  'day',
  'month',
]);

export type CostQuantity = Record<string, number>;
export type CostMeta = Record<string, string | number | boolean | null>;
export type CostEventInput = {
  id?: string | null;
  at?: Timestamp;
  account: string;
  botId?: string | null;
  chatId?: string | null;
  runId?: string | null;
  source: string;
  kind: string;
  resource: string;
  quantity?: CostQuantity;
  amountMicros?: Micros | null;
  currency?: string;
  pricing: string;
  meta?: CostMeta | null;
};
export type CostRow = {
  id: string;
  at: Timestamp;
  account: string;
  botId: string | null;
  chatId: string | null;
  runId: string | null;
  source: string;
  kind: string;
  resource: string;
  quantity: string;
  amountMicros: Micros | null;
  currency: 'USD';
  pricing: string;
  meta: string;
};
export type RecordedCost = Omit<CostRow, 'quantity' | 'meta'> & {
  quantity: CostQuantity;
  meta: CostMeta;
};
export type CostEvent = Omit<RecordedCost, 'account' | 'currency'>;
export type CostGroup = {
  key: string;
  events: number;
  amountMicros: Micros;
  quantity: CostQuantity;
};
export type CostSummary = {
  account: string;
  from: Timestamp;
  to: Timestamp;
  currency: 'USD';
  amountMicros: Micros;
  events: number;
  groupBy?: string;
  groups?: CostGroup[];
};
export type CostSummaryQuery = {
  account?: string;
  from?: Timestamp;
  to?: Timestamp;
  groupBy?: string;
  source?: string;
};
export type SourceTotal = {
  source: string;
  events: number;
  amountMicros: Micros;
  quantity: CostQuantity;
};
export type OwnerKeyUse = { account: string; source: string; calls: number; amountMicros: Micros };
export type ChatRunCost = {
  runId: string;
  started: Timestamp;
  at: Timestamp;
  events: number;
  amountMicros: Micros | null;
  tokens: TokenCount;
  local: boolean;
};
type Range = { from: Timestamp; to: Timestamp };

const FIELDS = [
  'id',
  'at',
  'account',
  'botId',
  'chatId',
  'runId',
  'source',
  'kind',
  'resource',
  'quantity',
  'amountMicros',
  'currency',
  'pricing',
  'meta',
];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTENT_KEYS =
  /^(content|text|message|messages|prompt|body|input|output|reply|transcript|instructions)$/i;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

function plainObject<T>(value: T, name: string): T {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${name} must be an object.`);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null)
    throw new Error(`${name} must be a plain object.`);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || !KEY.test(key))
      throw new Error(`${name} has an unsupported key.`);
  }
  return value;
}
function optionalId(value: unknown, name: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value || value.length > 200)
    throw new Error(`${name} must be a string of at most 200 characters.`);
  return value;
}
function member(value: unknown, list: readonly string[], name: string): string {
  if (typeof value !== 'string' || !list.includes(value))
    throw new Error(`${name} must be one of ${list.join(', ')}.`);
  return value;
}
function quantity(value: CostQuantity): string {
  plainObject(value, 'Cost quantity');
  const keys = Object.keys(value);
  if (keys.length > 12) throw new Error('Cost quantity has too many fields.');
  for (const key of keys) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0)
      throw new Error('Cost quantity values must be non-negative numbers.');
  }
  return JSON.stringify(value);
}
function meta(value: CostMeta | null | undefined): string {
  if (value === undefined || value === null) return '{}';
  plainObject(value, 'Cost meta');
  const keys = Object.keys(value);
  if (keys.length > 8) throw new Error('Cost meta has too many fields.');
  for (const key of keys) {
    if (CONTENT_KEYS.test(key)) throw new Error('Cost meta never holds content.');
    const item = value[key];
    if (
      !(
        item === null ||
        typeof item === 'boolean' ||
        (typeof item === 'number' && Number.isFinite(item)) ||
        (typeof item === 'string' && item.length <= 120)
      )
    ) {
      throw new Error('Cost meta values must be short strings, numbers, booleans or null.');
    }
  }
  return JSON.stringify(value);
}

export function costRow(event: CostEventInput, now: Timestamp = Date.now()): CostRow {
  plainObject(event, 'Cost event');
  if (Object.keys(event).some((key) => !FIELDS.includes(key)))
    throw new Error('Cost event has an unsupported field.');
  const account = optionalId(event.account, 'Cost account');
  if (!account) throw new Error('Cost account is required.');
  const resource = optionalId(event.resource, 'Cost resource');
  if (!resource) throw new Error('Cost resource is required.');
  const at = event.at === undefined ? now : event.at;
  if (!Number.isSafeInteger(at) || at < 0)
    throw new Error('Cost time must be a millisecond timestamp.');
  const amountMicros = event.amountMicros === undefined ? null : event.amountMicros;
  if (amountMicros !== null && (!Number.isSafeInteger(amountMicros) || amountMicros < 0))
    throw new Error('Cost amount must be a non-negative whole number of micro-units, or null.');
  const pricing = member(event.pricing, COST_PRICING, 'Cost pricing');
  if (pricing === 'metered' && amountMicros === null)
    throw new Error('A metered cost needs an amount.');
  const currency = event.currency === undefined ? 'USD' : event.currency;
  if (currency !== 'USD') throw new Error('Cost currency must be USD.');
  return {
    id: optionalId(event.id, 'Cost id') || randomUUID(),
    at,
    account,
    botId: optionalId(event.botId, 'Cost bot'),
    chatId: optionalId(event.chatId, 'Cost chat'),
    runId: optionalId(event.runId, 'Cost run'),
    source: member(event.source, COST_SOURCES, 'Cost source'),
    kind: member(event.kind, COST_KINDS, 'Cost kind'),
    resource,
    quantity: quantity(event.quantity ?? {}),
    amountMicros,
    currency,
    pricing,
    meta: meta(event.meta),
  };
}

export function monthStart(now: Timestamp = Date.now()): Timestamp {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

const GROUP_SQL: Record<string, string> = {
  source: 'source',
  kind: 'kind',
  resource: 'resource',
  botId: 'botId',
  chatId: 'chatId',
  runId: 'runId',
  pricing: 'pricing',
  day: "strftime('%Y-%m-%d', at / 1000, 'unixepoch')",
  month: "strftime('%Y-%m', at / 1000, 'unixepoch')",
};

export class Costs {
  declare db: DatabaseSync;
  declare now: () => Timestamp;

  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => Timestamp } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS cost_events (
        id TEXT PRIMARY KEY, at INTEGER NOT NULL, account TEXT NOT NULL,
        botId TEXT, chatId TEXT, runId TEXT,
        source TEXT NOT NULL, kind TEXT NOT NULL, resource TEXT NOT NULL,
        quantity TEXT NOT NULL, amountMicros INTEGER, currency TEXT NOT NULL,
        pricing TEXT NOT NULL, meta TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS cost_events_account_at ON cost_events(account, at);
      CREATE INDEX IF NOT EXISTS cost_events_bot_kind_at ON cost_events(botId, kind, at);
      CREATE INDEX IF NOT EXISTS cost_events_run ON cost_events(runId);
      CREATE INDEX IF NOT EXISTS cost_events_kind_at ON cost_events(kind, at);
      CREATE INDEX IF NOT EXISTS cost_events_chat_kind_at ON cost_events(chatId, kind, at);
      CREATE INDEX IF NOT EXISTS cost_events_account_chat ON cost_events(account, chatId, runId);
      CREATE INDEX IF NOT EXISTS cost_events_owner_at ON cost_events(at) WHERE json_extract(meta,'$.via')='owner';
      CREATE TRIGGER IF NOT EXISTS cost_events_no_update BEFORE UPDATE ON cost_events BEGIN SELECT RAISE(ABORT, 'cost_events is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS cost_events_no_delete BEFORE DELETE ON cost_events BEGIN SELECT RAISE(ABORT, 'cost_events is append-only'); END;`);
  }
  record(event: CostEventInput): RecordedCost {
    const row = costRow(event, this.now());
    this.db
      .prepare(`INSERT INTO cost_events (id,at,account,botId,chatId,runId,source,kind,resource,quantity,amountMicros,currency,pricing,meta)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
      .run(
        row.id,
        row.at,
        row.account,
        row.botId,
        row.chatId,
        row.runId,
        row.source,
        row.kind,
        row.resource,
        row.quantity,
        row.amountMicros,
        row.currency,
        row.pricing,
        row.meta,
      );
    return {
      ...row,
      quantity: JSON.parse(row.quantity) as CostQuantity,
      meta: JSON.parse(row.meta) as CostMeta,
    };
  }
  summary({ account, from = 0, to, groupBy, source }: CostSummaryQuery = {}): CostSummary {
    if (typeof account !== 'string' || !account) throw new Error('Cost summary needs an account.');
    const end = to === undefined ? this.now() + 1 : to;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(end) || from < 0 || end < from)
      throw new Error('Cost summary range must be millisecond timestamps.');
    if (groupBy !== undefined && !COST_GROUPS.includes(groupBy))
      throw new Error(`Group costs by one of ${COST_GROUPS.join(', ')}.`);
    if (source !== undefined) member(source, COST_SOURCES, 'Cost source');
    const where = `account=? AND at>=? AND at<?${source ? ' AND source=?' : ''}`;
    const params = [account, from, end, ...(source ? [source] : [])];
    const group = groupBy ? GROUP_SQL[groupBy] : "'all'";
    type GroupRow = { key: string; events: number; amountMicros: Micros; quantities: string };
    const rows = this.db
      .prepare(`SELECT ${group} AS key, COUNT(*) AS events, COALESCE(SUM(amountMicros),0) AS amountMicros, json_group_array(json(quantity)) AS quantities
      FROM cost_events WHERE ${where} GROUP BY key ORDER BY amountMicros DESC, key`)
      .all(...params) as GroupRow[];
    const groups = rows.map((row) => ({
      key: row.key,
      events: row.events,
      amountMicros: row.amountMicros,
      quantity: sumQuantities(JSON.parse(row.quantities) as CostQuantity[]),
    }));
    return {
      account,
      from,
      to: end,
      currency: 'USD',
      amountMicros: groups.reduce((sum, g) => sum + g.amountMicros, 0),
      events: groups.reduce((sum, g) => sum + g.events, 0),
      ...(groupBy ? { groupBy, groups } : {}),
    };
  }
  meteredTotal({
    account,
    from,
    to = this.now() + 1,
  }: {
    account: string;
    from: Timestamp;
    to?: Timestamp;
  }): Micros {
    return (
      this.db
        .prepare(
          "SELECT COALESCE(SUM(amountMicros),0) AS amountMicros FROM cost_events WHERE account=? AND at>=? AND at<? AND pricing='metered'",
        )
        .get(account, from, to) as { amountMicros: Micros }
    ).amountMicros;
  }
  events({ account, from, to }: { account: string } & Range): CostEvent[] {
    if (typeof account !== 'string' || !account) throw new Error('Cost events need an account.');
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
      throw new Error('Cost event range must be millisecond timestamps.');
    type EventRow = Omit<CostRow, 'account' | 'currency'>;
    return (
      this.db
        .prepare(`SELECT id,at,botId,chatId,runId,source,kind,resource,quantity,amountMicros,pricing,meta FROM cost_events
      WHERE account=? AND at>=? AND at<? ORDER BY at, id`)
        .all(account, from, to) as EventRow[]
    ).map((row) => ({
      ...row,
      quantity: JSON.parse(row.quantity) as CostQuantity,
      meta: JSON.parse(row.meta) as CostMeta,
    }));
  }
  workspaceTotals({ from, to, through }: Range & { through: number }): SourceTotal[] {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
      throw new Error('Cost total range must be millisecond timestamps.');
    type SourceRow = { source: string; events: number; amountMicros: Micros; quantities: string };
    return (
      this.db
        .prepare(`SELECT source, COUNT(*) AS events, COALESCE(SUM(amountMicros),0) AS amountMicros, json_group_array(json(quantity)) AS quantities
      FROM cost_events WHERE at>=? AND at<? AND rowid<=? GROUP BY source ORDER BY source`)
        .all(from, to, through) as SourceRow[]
    ).map((row) => ({
      source: row.source,
      events: row.events,
      amountMicros: row.amountMicros,
      quantity: sumQuantities(JSON.parse(row.quantities) as CostQuantity[]),
    }));
  }
  viaOwner({ from, to, through }: Range & { through: number }): OwnerKeyUse[] {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
      throw new Error('Cost range must be millisecond timestamps.');
    return this.db
      .prepare(`SELECT account, source, COUNT(*) AS calls, COALESCE(SUM(amountMicros),0) AS amountMicros FROM cost_events WHERE at>=? AND at<? AND rowid<=? AND ${OWNER_KEY_USE}
      GROUP BY account, source ORDER BY account, source`)
      .all(from, to, through) as OwnerKeyUse[];
  }
  viaOwnerTotal({
    from,
    to = this.now() + 1,
    source,
    metered = false,
  }: {
    from: Timestamp;
    to?: Timestamp;
    source?: string;
    metered?: boolean;
  }): Micros {
    return (
      this.db
        .prepare(
          `SELECT COALESCE(SUM(amountMicros),0) AS amountMicros FROM cost_events WHERE at>=? AND at<? AND json_extract(meta,'$.via')='owner'${source ? ' AND source=?' : ''}${metered ? " AND pricing='metered'" : ''}`,
        )
        .get(from, to, ...(source ? [source] : [])) as { amountMicros: Micros }
    ).amountMicros;
  }
  chatRuns({ account, chatId }: { account: unknown; chatId: unknown }): ChatRunCost[] {
    if (typeof account !== 'string' || !account || typeof chatId !== 'string' || !chatId) return [];
    type RunRow = {
      runId: string;
      started: Timestamp;
      at: Timestamp;
      events: number;
      amountMicros: Micros | null;
      metered: number;
      local: number;
      quantities: string;
    };
    return (
      this.db
        .prepare(`SELECT runId, MIN(at) AS started, MAX(at) AS at, COUNT(*) AS events, SUM(amountMicros) AS amountMicros,
        SUM(pricing='metered') AS metered, SUM(source='local_model') AS local, json_group_array(json(quantity)) AS quantities
      FROM cost_events WHERE account=? AND chatId=? AND runId IS NOT NULL GROUP BY runId ORDER BY at DESC LIMIT 500`)
        .all(account, chatId) as RunRow[]
    ).map((row) => {
      const quantity = sumQuantities(JSON.parse(row.quantities) as CostQuantity[]);
      return {
        runId: row.runId,
        started: row.started,
        at: row.at,
        events: row.events,
        amountMicros: row.metered ? (row.amountMicros ?? 0) : null,
        tokens: tokensOf(quantity),
        local: row.local === row.events,
      };
    });
  }
  lastPrompt(
    chatId: string,
    since: Timestamp = 0,
  ): { resource: string; tokens: TokenCount; at: Timestamp } | null {
    type PromptRow = { resource: string; quantity: string; at: Timestamp };
    const rows = this.db
      .prepare(
        "SELECT resource, quantity, at FROM cost_events WHERE chatId=? AND kind='conversation' AND at>? ORDER BY at DESC, rowid DESC LIMIT 20",
      )
      .all(chatId, since) as PromptRow[];
    for (const row of rows) {
      const tokens = promptTokens(JSON.parse(row.quantity) as CostQuantity);
      if (tokens > 0) return { resource: row.resource, tokens, at: row.at };
    }
    return null;
  }
  idleChats({ from, to, limit = 50 }: Range & { limit?: number }): string[] {
    return (
      this.db
        .prepare(
          "SELECT chatId FROM cost_events WHERE kind='conversation' AND chatId IS NOT NULL AND at>=? GROUP BY chatId HAVING MAX(at)<? ORDER BY MAX(at) DESC LIMIT ?",
        )
        .all(from, to, limit) as { chatId: string }[]
    ).map((row) => row.chatId);
  }
  runCostsByLatestRun(
    latestRunIds: string,
  ): Map<string, { amountMicros: Micros; currency: 'USD' }> {
    const rows = this.db
      .prepare(
        `SELECT runId, COALESCE(SUM(amountMicros),0) AS amountMicros FROM cost_events WHERE pricing='metered' AND runId IN (${latestRunIds}) GROUP BY runId`,
      )
      .all() as { runId: string; amountMicros: Micros }[];
    return new Map(
      rows.map((row) => [row.runId, { amountMicros: row.amountMicros, currency: 'USD' as const }]),
    );
  }
}

export function tokensOf(quantity: CostQuantity | null | undefined): TokenCount {
  return (
    (quantity?.inputTokens || 0) +
    (quantity?.outputTokens || 0) +
    (quantity?.cacheRead || 0) +
    (quantity?.cacheWrite || 0)
  );
}

function sumQuantities(list: CostQuantity[]): CostQuantity {
  const out: CostQuantity = {};
  for (const item of list)
    for (const [key, value] of Object.entries(item)) out[key] = (out[key] || 0) + value;
  return out;
}
