import type { DatabaseSync } from 'node:sqlite';

export const FREE_ALLOWANCE = 10_000;
const DAY_MS = 86_400_000;
const month = (time: number) => new Date(time).toISOString().slice(0, 7);
const monthStart = (time: number) => {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
};

export type UsageLevel = 'ok' | 'warning' | 'capped';
type Options = {
  db: DatabaseSync;
  allowance?: number;
  report: ((from: number, to: number) => Promise<number>) | null;
  clock: () => number;
};

export class ConnectorUsage {
  readonly cap: number;
  readonly warnAt: number;
  private readonly options: Options;
  private attempted = 0;
  constructor(options: Options) {
    this.options = options;
    const allowance = options.allowance ?? FREE_ALLOWANCE;
    this.cap = Math.floor(allowance * 0.9);
    this.warnAt = Math.floor(allowance * 0.75);
    options.db.exec(`
      CREATE TABLE IF NOT EXISTS connector_usage (broker TEXT NOT NULL, month TEXT NOT NULL, account TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY (broker, month, account));
      CREATE TABLE IF NOT EXISTS connector_usage_reported (broker TEXT NOT NULL, month TEXT NOT NULL, calls INTEGER NOT NULL, checkedAt INTEGER NOT NULL, PRIMARY KEY (broker, month));
    `);
  }
  private reported() {
    return this.options.db
      .prepare(
        "SELECT calls, checkedAt FROM connector_usage_reported WHERE broker='composio' AND month=?",
      )
      .get(month(this.options.clock())) as { calls: number; checkedAt: number } | undefined;
  }
  get used() {
    const counted = this.options.db
      .prepare(
        "SELECT COALESCE(SUM(calls), 0) AS calls FROM connector_usage WHERE broker='composio' AND month=?",
      )
      .get(month(this.options.clock())) as { calls: number };
    return Math.max(counted.calls, this.reported()?.calls ?? 0);
  }
  get level(): UsageLevel {
    const used = this.used;
    return used >= this.cap ? 'capped' : used >= this.warnAt ? 'warning' : 'ok';
  }
  reserve(account: string) {
    this.refresh();
    if (this.used >= this.cap) return false;
    this.options.db
      .prepare(
        "INSERT INTO connector_usage VALUES ('composio', ?, ?, 1) ON CONFLICT (broker, month, account) DO UPDATE SET calls = calls + 1",
      )
      .run(month(this.options.clock()), account);
    return true;
  }
  refresh() {
    const now = this.options.clock(),
      last = Math.max(this.attempted, this.reported()?.checkedAt ?? 0);
    if (!this.options.report || now - last < DAY_MS) return;
    this.attempted = now;
    void this.options
      .report(monthStart(now), now)
      .then((calls) => {
        this.options.db
          .prepare(
            "INSERT INTO connector_usage_reported VALUES ('composio', ?, ?, ?) ON CONFLICT (broker, month) DO UPDATE SET calls = excluded.calls, checkedAt = excluded.checkedAt",
          )
          .run(month(now), calls, now);
      })
      .catch(() => {});
  }
}
