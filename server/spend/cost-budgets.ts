import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { UNKNOWN_SPEND } from './personal-spend-holds.ts';
import type { UnknownSpendHold } from './personal-spend-holds.ts';
import type { Costs } from './costs.ts';
import type { Micros, Timestamp } from './units.ts';
import { WORKSPACE_OWNER, UserRefusal } from '../access/index.ts';

export const WARN_AT = 0.8;
const MAX_USD = 100_000;
export const CAPPED_SOURCES = Object.freeze([
  'openrouter',
  'cloud_computer',
  'speech',
  'web_search',
]);
export const OVERALL = '*';

export type BudgetState = 'ok' | 'warning' | 'reached';
export type FixedCost = {
  id: string;
  name: string;
  monthlyMicros: Micros;
  startsAt: Timestamp;
  endsAt: Timestamp | null;
};
export type BudgetDay = { from: Timestamp; to: Timestamp; dayOfMonth: number; monthDays: number };
export type PendingSpend = Record<string, Micros>;
type InflightSource = {
  source: string;
  reservedOf: (account: string) => Micros;
  unknownOf: (account: string) => UnknownSpendHold[];
};
export type OverallSpend = { spentMicros: Micros; reservedMicros: Micros };
export type CostBudgetsOptions = {
  now?: () => Timestamp;
  costs?: Costs | null;
  periodStart?: (() => Timestamp) | null;
  owner?: string;
};

const usd = (micros: Micros) =>
  (micros / 1e6).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const overallLimitMessage = (capMicros: Micros) =>
  `Your overall monthly limit of ${usd(capMicros)} is used up. Raise it in Settings → Usage & limits.`;
export class OverallLimitError extends UserRefusal {
  declare code: string;
  declare capMicros: Micros;
  constructor(capMicros: Micros, unknown = false) {
    super(`${overallLimitMessage(capMicros)}${unknown ? ` ${UNKNOWN_SPEND}` : ''}`);
    this.name = 'OverallLimitError';
    this.code = 'overall_cap_reached';
    this.capMicros = capMicros;
  }
}

export function usdToMicros(
  value: unknown,
  { what = 'monthly limit', allowNull = true }: { what?: string; allowNull?: boolean } = {},
): Micros | null {
  if (value === null && allowNull) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_USD) {
    throw new Error(
      `Set a ${what} between $0.01 and $${MAX_USD.toLocaleString('en-US')}${allowNull ? ', or none' : ''}.`,
    );
  }
  const micros = Math.round(value * 1_000_000);
  if (micros < 10_000)
    throw new Error(`Set a ${what} of at least $0.01${allowNull ? ', or none' : ''}.`);
  return micros;
}

export function budgetState(
  spentMicros: Micros,
  capMicros: Micros | null | undefined,
): BudgetState {
  if (capMicros === null || capMicros === undefined) return 'ok';
  if (spentMicros >= capMicros) return 'reached';
  return spentMicros >= capMicros * WARN_AT ? 'warning' : 'ok';
}

export class CostBudgets {
  declare db: DatabaseSync;
  declare now: () => Timestamp;
  declare costs: Costs | null;
  declare periodStart: (() => Timestamp) | null;
  declare owner: string;
  declare inflight: InflightSource[];

  constructor(
    db: DatabaseSync,
    {
      now = Date.now,
      costs = null,
      periodStart = null,
      owner = WORKSPACE_OWNER,
    }: CostBudgetsOptions = {},
  ) {
    this.db = db;
    this.now = now;
    this.costs = costs;
    this.periodStart = periodStart;
    this.owner = owner;
    this.inflight = [];
    db.exec(`CREATE TABLE IF NOT EXISTS cost_caps (account TEXT NOT NULL, source TEXT NOT NULL, monthlyCapMicros INTEGER, updated INTEGER NOT NULL, PRIMARY KEY(account, source));
      CREATE TABLE IF NOT EXISTS cost_fixed (id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, monthlyMicros INTEGER NOT NULL,
        startsAt INTEGER NOT NULL, endsAt INTEGER, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS cost_fixed_account ON cost_fixed(account);`);
  }
  cap(account: string, source: string): Micros | null {
    type CapRow = { monthlyCapMicros: Micros | null };
    return (
      (
        this.db
          .prepare('SELECT monthlyCapMicros FROM cost_caps WHERE account=? AND source=?')
          .get(account, source) as CapRow | undefined
      )?.monthlyCapMicros ?? null
    );
  }
  setCap(account: string, source: string, monthlyUsd: unknown): Micros | null {
    if (source === 'openrouter' || !CAPPED_SOURCES.includes(source))
      throw new Error('Choose a metered source to limit.');
    return this.saveCap(account, source, usdToMicros(monthlyUsd));
  }
  saveCap(account: string, source: string, micros: Micros | null): Micros | null {
    this.db
      .prepare(
        'INSERT INTO cost_caps VALUES (?,?,?,?) ON CONFLICT(account, source) DO UPDATE SET monthlyCapMicros=excluded.monthlyCapMicros, updated=excluded.updated',
      )
      .run(account, source, micros, this.now());
    return micros;
  }

  overallCap(account: string): Micros | null {
    return this.cap(account, OVERALL);
  }
  setOverall(account: string, monthlyUsd: unknown): Micros | null {
    return this.saveCap(
      account,
      OVERALL,
      usdToMicros(monthlyUsd, { what: 'overall monthly limit' }),
    );
  }
  track(
    source: string,
    reservedOf: (account: string) => Micros,
    unknownOf: (account: string) => UnknownSpendHold[] = () => [],
  ): void {
    this.inflight.push({ source, reservedOf, unknownOf });
  }
  unknownHolds(account: string): (UnknownSpendHold & { source: string })[] {
    return this.inflight.flatMap(({ source, unknownOf }) =>
      unknownOf(account).map((hold) => ({ ...hold, source })),
    );
  }
  overallSpend(account: string, { pending = {} }: { pending?: PendingSpend } = {}): OverallSpend {
    const from = this.costs && this.periodStart ? this.periodStart() : null;
    const spentMicros =
      from === null
        ? 0
        : this.costs!.meteredTotal({ account, from }) +
          (account === this.owner ? this.costs!.viaOwnerTotal({ from, metered: true }) : 0);
    let reservedMicros = 0;
    for (const { source, reservedOf } of this.inflight)
      reservedMicros += Object.hasOwn(pending, source) ? pending[source]! : reservedOf(account);
    return { spentMicros, reservedMicros };
  }
  assertOverall(
    account: string,
    estimateMicros: Micros,
    { pending }: { pending?: PendingSpend } = {},
  ): void {
    const cap = this.overallCap(account);
    if (cap === null) return;
    const { spentMicros, reservedMicros } = this.overallSpend(account, { pending });
    if (spentMicros + reservedMicros + Math.max(0, estimateMicros) > cap)
      throw new OverallLimitError(cap, this.unknownHolds(account).length > 0);
  }
  overallReached(account: string): boolean {
    const cap = this.overallCap(account);
    if (cap === null) return false;
    const { spentMicros, reservedMicros } = this.overallSpend(account);
    return spentMicros + reservedMicros >= cap;
  }

  fixed(
    account: string,
    { from = 0, to = Number.MAX_SAFE_INTEGER }: { from?: Timestamp; to?: Timestamp } = {},
  ): FixedCost[] {
    return this.db
      .prepare(
        'SELECT id,name,monthlyMicros,startsAt,endsAt FROM cost_fixed WHERE account=? AND startsAt<? AND (endsAt IS NULL OR endsAt>?) AND (endsAt IS NULL OR endsAt>startsAt) ORDER BY created, id',
      )
      .all(account, to, from) as FixedCost[];
  }
  addFixed(
    account: string,
    { name, monthlyUsd }: { name: unknown; monthlyUsd: unknown },
    startsAt: Timestamp,
  ): string {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60)
      throw new Error('Name the cost in 60 characters or fewer, like “Server”.');
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('Use plain text for the name.');
    const monthlyMicros = usdToMicros(monthlyUsd, { what: 'monthly amount', allowNull: false });
    if (
      (
        this.db
          .prepare('SELECT COUNT(*) AS n FROM cost_fixed WHERE account=? AND endsAt IS NULL')
          .get(account) as { n: number }
      ).n >= 50
    )
      throw new Error('Remove a fixed cost before adding another (50 at most).');
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO cost_fixed VALUES (?,?,?,?,?,NULL,?)')
      .run(id, account, name.trim(), monthlyMicros, startsAt, this.now());
    return id;
  }
  removeFixed(account: string, id: unknown, todayStart: Timestamp): void {
    type EndRow = { id: string; startsAt: Timestamp; endsAt: Timestamp | null };
    const row =
      typeof id === 'string'
        ? (this.db
            .prepare('SELECT id,startsAt,endsAt FROM cost_fixed WHERE id=? AND account=?')
            .get(id, account) as EndRow | undefined)
        : null;
    if (!row) throw new Error('That fixed cost isn’t yours or no longer exists.');
    if (row.endsAt === null)
      this.db
        .prepare('UPDATE cost_fixed SET endsAt=? WHERE id=?')
        .run(row.startsAt >= todayStart ? row.startsAt : this.now(), id as string);
  }
  daily(account: string, days: BudgetDay[]): Micros[] {
    if (!days.length) return [];
    const rows = this.fixed(account, { from: days[0]!.from, to: days.at(-1)!.to });
    return days.map((day) => {
      let micros = 0;
      for (const row of rows) {
        if (row.startsAt >= day.to || (row.endsAt !== null && row.endsAt <= day.from)) continue;
        const base = Math.floor(row.monthlyMicros / day.monthDays),
          extra = row.monthlyMicros % day.monthDays;
        micros += base + (day.dayOfMonth <= extra ? 1 : 0);
      }
      return micros;
    });
  }
}
