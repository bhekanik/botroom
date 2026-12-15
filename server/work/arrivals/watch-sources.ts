import { createHash, randomBytes } from 'node:crypto';
import { watchBackoffMs } from '../watch-probe.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock, Timestamp } from '../units.ts';

export const ARRIVAL_LIMITS = Object.freeze({
  seenMax: 500,
  wakesPerBotPerHour: 12,
  hourMs: 3600_000,
  firstCheckMs: 30_000,
  checksPerTick: 4,
});

export type ArrivalLimits = typeof ARRIVAL_LIMITS;
export type WatchSourceRow = {
  watchId: string;
  watchKind: 'work' | 'schedule';
  workItemId: string | null;
  botId: string;
  account: string;
  chatId: string;
  tool: string;
  argsJson: string;
  everyMinutes: number;
  salt: string;
  seenJson: string;
  baselined: number;
  newestItemAt: Timestamp | null;
  lastArrival: Timestamp | null;
  lastChecked: Timestamp | null;
  nextCheck: Timestamp;
  failures: number;
  wakesJson: string;
  created: Timestamp;
};
export type NewWatchSource = Pick<
  WatchSourceRow,
  'watchId' | 'workItemId' | 'botId' | 'account' | 'chatId' | 'tool' | 'everyMinutes'
> & { args: unknown };
export type Observation = { ids: string[]; newestAt: Timestamp | null };
export type Arrivals = { hashes: string[]; count: number };

export const hashItem = (salt: string, id: string): string =>
  createHash('sha256').update(`${salt}\0${id}`).digest('base64url').slice(0, 22);

export function watchStatus(
  db: DatabaseSync,
  watchId: string,
): { watchProblem: 'read_failed' | null; watchLastArrival: Timestamp | null } {
  try {
    const row = db
      .prepare('SELECT failures,lastArrival FROM watch_sources WHERE watchId=?')
      .get(watchId) as { failures: number; lastArrival: Timestamp | null } | undefined;
    return {
      watchProblem: row && row.failures > 0 ? 'read_failed' : null,
      watchLastArrival: row?.lastArrival ?? null,
    };
  } catch {
    return { watchProblem: null, watchLastArrival: null };
  }
}

export class WatchSources {
  declare readonly db: DatabaseSync;
  declare readonly now: Clock;
  declare readonly limits: ArrivalLimits;
  constructor(
    db: DatabaseSync,
    { now = Date.now, limits = {} }: { now?: Clock; limits?: Partial<ArrivalLimits> } = {},
  ) {
    this.db = db;
    this.now = now;
    this.limits = { ...ARRIVAL_LIMITS, ...limits };
    db.exec(`CREATE TABLE IF NOT EXISTS watch_sources(
      watchId TEXT PRIMARY KEY, watchKind TEXT NOT NULL, workItemId TEXT, botId TEXT NOT NULL,
      account TEXT NOT NULL, chatId TEXT NOT NULL, tool TEXT NOT NULL, argsJson TEXT NOT NULL,
      everyMinutes INTEGER NOT NULL, salt TEXT NOT NULL, seenJson TEXT NOT NULL DEFAULT '[]',
      baselined INTEGER NOT NULL DEFAULT 0, newestItemAt INTEGER, lastArrival INTEGER, lastChecked INTEGER,
      nextCheck INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0,
      wakesJson TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS watch_sources_due ON watch_sources(nextCheck);
    CREATE UNIQUE INDEX IF NOT EXISTS watch_sources_item ON watch_sources(workItemId) WHERE workItemId IS NOT NULL;`);
  }

  get(watchId: string): WatchSourceRow | null {
    return (
      (this.db.prepare('SELECT * FROM watch_sources WHERE watchId=?').get(watchId) as
        | WatchSourceRow
        | undefined) ?? null
    );
  }

  forItem(workItemId: string): WatchSourceRow | null {
    return (
      (this.db.prepare('SELECT * FROM watch_sources WHERE workItemId=?').get(workItemId) as
        | WatchSourceRow
        | undefined) ?? null
    );
  }

  ensure(source: NewWatchSource): WatchSourceRow {
    const at = this.now();
    this.db
      .prepare(`INSERT OR IGNORE INTO watch_sources(watchId,watchKind,workItemId,botId,account,chatId,tool,argsJson,everyMinutes,salt,nextCheck,created)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        source.watchId,
        source.workItemId ? 'work' : 'schedule',
        source.workItemId,
        source.botId,
        source.account,
        source.chatId,
        source.tool,
        JSON.stringify(source.args),
        source.everyMinutes,
        randomBytes(16).toString('base64url'),
        at + this.limits.firstCheckMs,
        at,
      );
    return this.get(source.watchId)!;
  }

  restart(watchId: string): void {
    const at = this.now();
    this.db
      .prepare(
        "UPDATE watch_sources SET seenJson='[]',baselined=0,newestItemAt=NULL,failures=0,nextCheck=? WHERE watchId=?",
      )
      .run(at + this.limits.firstCheckMs, watchId);
  }

  remove(watchId: string): number {
    return Number(
      this.db.prepare('DELETE FROM watch_sources WHERE watchId=?').run(watchId).changes,
    );
  }

  removeForItem(workItemId: string): string | null {
    const row = this.forItem(workItemId);
    if (row) this.remove(row.watchId);
    return row?.watchId ?? null;
  }

  due(at: Timestamp = this.now()): WatchSourceRow[] {
    return this.db
      .prepare('SELECT * FROM watch_sources WHERE nextCheck<=? ORDER BY nextCheck LIMIT ?')
      .all(at, this.limits.checksPerTick) as WatchSourceRow[];
  }

  defer(watchId: string, until: Timestamp): void {
    this.db.prepare('UPDATE watch_sources SET nextCheck=? WHERE watchId=?').run(until, watchId);
  }

  resumeForAccount(account: string, tools?: readonly string[]): number {
    const at = this.now();
    if (tools?.length) {
      return Number(
        this.db
          .prepare(
            'UPDATE watch_sources SET failures=0,nextCheck=? WHERE account=? AND tool IN (SELECT value FROM json_each(?))',
          )
          .run(at, account, JSON.stringify(tools)).changes,
      );
    }
    return Number(
      this.db
        .prepare('UPDATE watch_sources SET failures=0,nextCheck=? WHERE account=?')
        .run(at, account).changes,
    );
  }

  observe(row: WatchSourceRow, seen: Observation): Arrivals | null {
    const at = this.now();
    const known = new Set(JSON.parse(row.seenJson) as string[]);
    const hashes = [...new Set(seen.ids.map((id) => hashItem(row.salt, id)))];
    const next = at + row.everyMinutes * 60_000;
    const newest = seen.newestAt ?? row.newestItemAt;
    if (!row.baselined) {
      this.db
        .prepare(
          'UPDATE watch_sources SET seenJson=?,baselined=1,newestItemAt=?,lastChecked=?,failures=0,nextCheck=? WHERE watchId=?',
        )
        .run(JSON.stringify(hashes.slice(-this.limits.seenMax)), newest, at, next, row.watchId);
      return null;
    }
    this.db
      .prepare(
        'UPDATE watch_sources SET newestItemAt=?,lastChecked=?,failures=0,nextCheck=? WHERE watchId=?',
      )
      .run(newest, at, next, row.watchId);
    const fresh = hashes.filter((hash) => !known.has(hash));
    return fresh.length ? { hashes: fresh, count: fresh.length } : null;
  }

  admit(watchId: string, hashes: string[]): void {
    const row = this.get(watchId);
    if (!row) return;
    const seen = [...new Set([...(JSON.parse(row.seenJson) as string[]), ...hashes])];
    this.db
      .prepare('UPDATE watch_sources SET seenJson=?,lastArrival=? WHERE watchId=?')
      .run(JSON.stringify(seen.slice(-this.limits.seenMax)), this.now(), watchId);
  }

  failed(row: Pick<WatchSourceRow, 'watchId' | 'everyMinutes' | 'failures'>): number {
    const failures = row.failures + 1;
    const at = this.now();
    const next = at + watchBackoffMs(row.everyMinutes, failures);
    this.db
      .prepare('UPDATE watch_sources SET failures=?,lastChecked=?,nextCheck=? WHERE watchId=?')
      .run(failures, at, next, row.watchId);
    return failures;
  }

  wakesInLastHour(botId: string, at: Timestamp = this.now()): number {
    const rows = this.db
      .prepare('SELECT wakesJson FROM watch_sources WHERE botId=?')
      .all(botId) as Pick<WatchSourceRow, 'wakesJson'>[];
    return rows.reduce(
      (total, row) =>
        total +
        (JSON.parse(row.wakesJson) as number[]).filter((time) => time > at - this.limits.hourMs)
          .length,
      0,
    );
  }

  recordWake(watchId: string, at: Timestamp = this.now()): void {
    const row = this.get(watchId);
    if (!row) return;
    const kept = (JSON.parse(row.wakesJson) as number[]).filter(
      (time) => time > at - this.limits.hourMs,
    );
    this.db
      .prepare('UPDATE watch_sources SET wakesJson=? WHERE watchId=?')
      .run(JSON.stringify([...kept, at]), watchId);
  }

  mayWake(row: WatchSourceRow, at: Timestamp = this.now()): boolean {
    return this.wakesInLastHour(row.botId, at) < this.limits.wakesPerBotPerHour;
  }
}
