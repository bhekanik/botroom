import { createHash, randomUUID } from 'node:crypto';
import { WATCH_LIMITS, formatWatchesContext, watchBackoffMs, watchUrl } from './watch-probe.ts';
import type { ProbeAnswer, WatchProbe } from './watch-probe.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ActionRow, WorkItem, WorkItemRow, WorkMeta, WorkScope } from './work-items.ts';
import type { Clock, Minutes, TaskKey, Timestamp } from './units.ts';

export { WATCH_LIMITS, watchUrl, createWatchProbe, watchBackoffMs } from './watch-probe.ts';
export type { ProbeAnswer, WatchProbe } from './watch-probe.ts';

const ACTIVE_STATUSES = ['open', 'waiting', 'blocked'];

type WatchLimits = typeof WATCH_LIMITS;
export type WatchProbeOutcome = keyof typeof watchProbeOutcomes;
export type WatchRow = {
  id: string;
  workItemId: string;
  botId: string;
  account: string;
  url: string;
  everyMinutes: Minutes;
  fingerprint: string | null;
  etag: string | null;
  lastModified: string | null;
  lastChecked: Timestamp | null;
  lastChanged: Timestamp | null;
  nextCheck: Timestamp;
  failures: number;
  revision: number;
  created: Timestamp;
  updated: Timestamp;
};
export type WorkWatch = Pick<
  WatchRow,
  | 'id'
  | 'workItemId'
  | 'url'
  | 'everyMinutes'
  | 'lastChecked'
  | 'lastChanged'
  | 'nextCheck'
  | 'failures'
  | 'revision'
  | 'created'
  | 'updated'
>;
export type WatchedItem = Pick<
  WorkItem,
  | 'id'
  | 'botId'
  | 'account'
  | 'title'
  | 'status'
  | 'doneWhen'
  | 'nextAction'
  | 'nextActionAt'
  | 'waitingOn'
  | 'authority'
  | 'lastOutcome'
  | 'revision'
>;
export type DueWatch = {
  watch: WorkWatch & Pick<WatchRow, 'etag' | 'lastModified'>;
  item: WatchedItem;
};
type DueWatchRow = WatchRow & {
  itemTitle: string;
  itemStatus: WorkItem['status'];
  itemRevision: number;
  itemNextAction: string | null;
  itemNextActionAt: Timestamp | null;
  itemDoneWhen: string;
  itemWaitingOn: string | null;
  itemAuthority: WorkItem['authority'];
  itemLastOutcome: string | null;
};
type WatchedWork = {
  scope(chatId: string, account: string): WorkScope | null;
  row(id: string, scope: WorkScope): WorkItemRow;
};
type WorkWatchesOptions = {
  work: WatchedWork;
  probe: WatchProbe;
  assertCurrent?: (meta: WorkMeta) => void;
  now?: Clock;
  limits?: Partial<WatchLimits>;
  hasArrival?: (itemId: string) => boolean;
};
type WatchArgs = { id: string; url?: unknown; everyMinutes?: unknown };
export type CheckedProbe = { changed: boolean; baseline: boolean };

export const watchProbeOutcomes = Object.freeze({
  baseline: Object.freeze({ fires: false, failures: 'reset' }),
  unchanged: Object.freeze({ fires: false, failures: 'reset' }),
  changed: Object.freeze({ fires: true, failures: 'reset' }),
  revalidated: Object.freeze({ fires: false, failures: 'reset' }),
  failed: Object.freeze({ fires: false, failures: 'increment' }),
});

export function decideWatchProbe(
  storedFingerprint: string | null,
  probe: ProbeAnswer,
): WatchProbeOutcome {
  if (probe.notModified) return 'revalidated';
  if (!storedFingerprint) return 'baseline';
  return storedFingerprint === fingerprintOf(probe) ? 'unchanged' : 'changed';
}

function object(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error(`Unsupported ${label} fields.`);
  return value as Record<string, unknown>;
}

function minutes(value: unknown): Minutes {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < WATCH_LIMITS.minEveryMinutes ||
    (value as number) > WATCH_LIMITS.maxEveryMinutes
  ) {
    throw new Error(
      `everyMinutes must be a whole number from ${WATCH_LIMITS.minEveryMinutes} to ${WATCH_LIMITS.maxEveryMinutes}.`,
    );
  }
  return value as number;
}

export function fingerprintOf({
  url,
  status,
  etag,
  lastModified,
  bodyHash,
}: Pick<ProbeAnswer, 'url' | 'status' | 'etag' | 'lastModified' | 'bodyHash'>): string {
  const identity = etag ? `etag:${etag}` : lastModified ? `lm:${lastModified}` : `body:${bodyHash}`;
  return createHash('sha256')
    .update(['v1', url, String(status), identity].join('\n'))
    .digest('hex');
}

export class WorkWatches {
  declare store: { db: DatabaseSync };
  declare db: DatabaseSync;
  declare work: WatchedWork;
  declare probe: WatchProbe;
  declare now: Clock;
  declare assertCurrent: (meta: WorkMeta) => void;
  declare limit: WatchLimits;
  declare hasArrival: (itemId: string) => boolean;
  constructor(
    store: { db: DatabaseSync },
    {
      work,
      probe,
      assertCurrent = () => {},
      now = Date.now,
      limits = {},
      hasArrival = () => false,
    }: WorkWatchesOptions,
  ) {
    this.store = store;
    this.db = store.db;
    this.work = work;
    this.probe = probe;
    this.now = now;
    this.assertCurrent = assertCurrent;
    this.limit = { ...WATCH_LIMITS, ...limits };
    this.hasArrival = hasArrival;
    this.db.exec(`CREATE TABLE IF NOT EXISTS work_watches(
        id TEXT PRIMARY KEY, workItemId TEXT NOT NULL UNIQUE, botId TEXT NOT NULL, account TEXT NOT NULL,
        url TEXT NOT NULL, everyMinutes INTEGER NOT NULL, fingerprint TEXT, etag TEXT, lastModified TEXT,
        lastChecked INTEGER, lastChanged INTEGER, nextCheck INTEGER NOT NULL,
        failures INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS work_watches_due ON work_watches(nextCheck);
      CREATE TABLE IF NOT EXISTS work_watch_actions(taskId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL);`);
  }

  scope(chatId: string, account: string): WorkScope | null {
    return this.work.scope(chatId, account);
  }

  present(row: WatchRow): WorkWatch;
  present(row: WatchRow | null | undefined): WorkWatch | null;
  present(row: WatchRow | null | undefined): WorkWatch | null {
    if (!row) return null;
    return {
      id: row.id,
      workItemId: row.workItemId,
      url: row.url,
      everyMinutes: row.everyMinutes,
      lastChecked: row.lastChecked,
      lastChanged: row.lastChanged,
      nextCheck: row.nextCheck,
      failures: row.failures,
      revision: row.revision,
      created: row.created,
      updated: row.updated,
    };
  }

  rowForItem(itemId: string): WatchRow | null {
    return (
      (this.db.prepare('SELECT * FROM work_watches WHERE workItemId=?').get(itemId) as
        | WatchRow
        | undefined) ?? null
    );
  }

  countFor(chatId: string, account: string): number {
    const scope = this.scope(chatId, account);
    if (!scope) return 0;
    return (
      this.db
        .prepare(`SELECT COUNT(*) AS n FROM work_watches w JOIN work_items i ON i.id = w.workItemId
      WHERE w.botId=? AND w.account=? AND i.status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`)
        .get(scope.botId, scope.account, ...ACTIVE_STATUSES) as { n: number }
    ).n;
  }

  attach<Item extends { id: string }>(items: Item[]): (Item & { watch?: WorkWatch | null })[] {
    let rows;
    try {
      rows = this.db.prepare('SELECT * FROM work_watches').all() as WatchRow[];
    } catch {
      return items;
    }
    const byItem = new Map(rows.map((row) => [row.workItemId, this.present(row)]));
    return items.map((item) => ({ ...item, watch: byItem.get(item.id) ?? null }));
  }

  activeScope(chatId: string, account: string): WorkScope {
    const scope = this.scope(chatId, account);
    if (!scope) throw new Error('Watches are available only in the bot owner’s own private chat.');
    return scope;
  }

  activeItem(scope: WorkScope, id: string): WorkItemRow {
    const row = this.work.row(id, scope);
    if (!ACTIVE_STATUSES.includes(row.status))
      throw new Error('A watch belongs to an open work item. This one is closed.');
    return row;
  }

  once<Result>(taskId: TaskKey | undefined, fingerprint: string, change: () => Result): Result {
    if (!taskId) return change();
    const prior = this.db.prepare('SELECT * FROM work_watch_actions WHERE taskId=?').get(taskId) as
      | ActionRow
      | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('This watch change was different on retry. Nothing was saved.');
      return JSON.parse(prior.result);
    }
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db
        .prepare('INSERT INTO work_watch_actions VALUES (?,?,?)')
        .run(taskId, fingerprint, JSON.stringify(result));
      if (own) this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  set(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const input = object(args, ['id', 'url', 'everyMinutes'], 'watch') as WatchArgs;
    if (typeof input.id !== 'string' || !input.id) throw new Error('Choose the work item id.');
    const url = watchUrl(input.url);
    if (!url)
      throw new Error(
        'A watch needs one https page address, without credentials, up to 2048 characters.',
      );
    const everyMinutes = minutes(input.everyMinutes);
    const scope = this.activeScope(chatId, account);
    this.assertCurrent(meta);
    const fingerprint = JSON.stringify([
      chatId,
      scope.botId,
      scope.account,
      input.id,
      url,
      everyMinutes,
    ]);
    return this.once(meta.taskId, fingerprint, () => {
      const item = this.activeItem(scope, input.id);
      if (this.hasArrival(item.id))
        throw new Error(
          'This item already has a watch on mail or a calendar. An item has one watch.',
        );
      const existing = this.rowForItem(item.id);
      const at = this.now();
      if (existing && existing.url !== url) {
        this.db
          .prepare(`UPDATE work_watches SET url=?,everyMinutes=?,fingerprint=NULL,etag=NULL,lastModified=NULL,lastChanged=NULL,
          failures=0,nextCheck=?,revision=revision+1,updated=? WHERE id=?`)
          .run(url, everyMinutes, at + 30_000, at, existing.id);
      } else if (existing) {
        this.db
          .prepare(
            'UPDATE work_watches SET everyMinutes=?,nextCheck=?,revision=revision+1,updated=? WHERE id=?',
          )
          .run(
            everyMinutes,
            Math.min(existing.nextCheck, at + everyMinutes * 60_000),
            at,
            existing.id,
          );
      } else {
        const count = (
          this.db
            .prepare('SELECT COUNT(*) AS n FROM work_watches WHERE botId=? AND account=?')
            .get(scope.botId, scope.account) as { n: number }
        ).n;
        if (count >= this.limit.perBot)
          throw new Error(`This bot already watches ${count} pages. Remove one first.`);
        this.db
          .prepare(`INSERT INTO work_watches(id,workItemId,botId,account,url,everyMinutes,fingerprint,etag,lastModified,lastChecked,lastChanged,nextCheck,failures,revision,created,updated)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(
            randomUUID(),
            item.id,
            scope.botId,
            scope.account,
            url,
            everyMinutes,
            null,
            null,
            null,
            null,
            null,
            at + 30_000,
            0,
            1,
            at,
            at,
          );
      }
      return {
        watch: this.present(this.rowForItem(item.id)),
        item: { id: item.id, revision: item.revision, title: item.title },
      };
    });
  }

  remove(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const input = object(args, ['id'], 'watch removal') as WatchArgs;
    if (typeof input.id !== 'string' || !input.id) throw new Error('Choose the work item id.');
    const scope = this.activeScope(chatId, account);
    this.assertCurrent(meta);
    return this.once(
      meta.taskId,
      JSON.stringify([chatId, scope.botId, scope.account, input.id]),
      () => {
        const item = this.work.row(input.id, scope);
        const removed = this.db
          .prepare('DELETE FROM work_watches WHERE workItemId=?')
          .run(item.id).changes;
        return { removed: removed > 0, workItemId: item.id };
      },
    );
  }

  removeForItem(itemId: string) {
    return this.db.prepare('DELETE FROM work_watches WHERE workItemId=?').run(itemId).changes;
  }

  due(now: Timestamp = this.now(), limit: number = WATCH_LIMITS.checksPerTick): DueWatch[] {
    const n = Number.isSafeInteger(limit)
      ? Math.min(Math.max(limit, 1), WATCH_LIMITS.checksPerTick)
      : WATCH_LIMITS.checksPerTick;
    const rows = this.db
      .prepare(`SELECT w.*, i.title AS itemTitle, i.status AS itemStatus, i.revision AS itemRevision, i.nextAction AS itemNextAction, i.nextActionAt AS itemNextActionAt,
        i.doneWhen AS itemDoneWhen, i.waitingOn AS itemWaitingOn, i.authority AS itemAuthority, i.lastOutcome AS itemLastOutcome
      FROM work_watches w JOIN work_items i ON i.id = w.workItemId
      WHERE w.nextCheck <= ? AND i.status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})
      ORDER BY w.nextCheck ASC LIMIT ?`)
      .all(now, ...ACTIVE_STATUSES, n) as DueWatchRow[];
    return rows.map((row) => ({
      watch: { ...this.present(row), etag: row.etag, lastModified: row.lastModified },
      item: {
        id: row.workItemId,
        botId: row.botId,
        account: row.account,
        title: row.itemTitle,
        status: row.itemStatus,
        doneWhen: row.itemDoneWhen,
        nextAction: row.itemNextAction,
        nextActionAt: row.itemNextActionAt,
        waitingOn: row.itemWaitingOn,
        authority: row.itemAuthority,
        lastOutcome: row.itemLastOutcome,
        revision: row.itemRevision,
      },
    }));
  }

  checked(
    watch: Pick<WorkWatch, 'id' | 'everyMinutes' | 'nextCheck'>,
    probe: ProbeAnswer,
    now: Timestamp = this.now(),
  ): CheckedProbe {
    const next = now + watch.everyMinutes * 60_000;
    if (probe.notModified) {
      this.db
        .prepare(`UPDATE work_watches SET lastChecked=?,etag=COALESCE(?,etag),lastModified=COALESCE(?,lastModified),
        failures=0,nextCheck=?,updated=? WHERE id=? AND nextCheck=?`)
        .run(now, probe.etag, probe.lastModified, next, now, watch.id, watch.nextCheck);
      return { changed: false, baseline: false };
    }
    const row = this.db.prepare('SELECT * FROM work_watches WHERE id=?').get(watch.id) as
      | WatchRow
      | undefined;
    if (!row) return { changed: false, baseline: false };
    const outcome = decideWatchProbe(row.fingerprint, probe);
    const stored =
      this.db
        .prepare(`UPDATE work_watches SET fingerprint=?,etag=?,lastModified=?,lastChecked=?,lastChanged=?,failures=0,nextCheck=?,updated=?
      WHERE id=? AND nextCheck=?`)
        .run(
          fingerprintOf(probe),
          probe.etag,
          probe.lastModified,
          now,
          outcome === 'changed' ? now : row.lastChanged,
          next,
          now,
          watch.id,
          watch.nextCheck,
        ).changes > 0;
    return stored
      ? { changed: watchProbeOutcomes[outcome].fires, baseline: outcome === 'baseline' }
      : { changed: false, baseline: false };
  }

  failed(
    watch: Pick<WorkWatch, 'id' | 'nextCheck'>,
    message: unknown,
    now: Timestamp = this.now(),
  ) {
    const row = this.db.prepare('SELECT * FROM work_watches WHERE id=?').get(watch.id) as
      | WatchRow
      | undefined;
    if (!row) return null;
    const failures = row.failures + 1;
    const backoff = watchBackoffMs(row.everyMinutes, failures, this.limit);
    const stored =
      this.db
        .prepare(
          'UPDATE work_watches SET failures=?,lastChecked=?,nextCheck=?,updated=? WHERE id=? AND nextCheck=?',
        )
        .run(failures, now, now + backoff, now, watch.id, watch.nextCheck).changes > 0;
    return stored
      ? { failures, nextCheck: now + backoff, message: String(message).slice(0, 300) }
      : null;
  }

  context(chatId: string, account: string): string | null {
    return this.contextWithIds(chatId, account).text;
  }
  contextWithIds(chatId: string, account: string): { text: string | null; shownIds: string[] } {
    const scope = this.scope(chatId, account);
    if (!scope) return { text: null, shownIds: [] };
    const rows = this.db
      .prepare(
        `SELECT w.*, i.title AS itemTitle FROM work_watches w JOIN work_items i ON i.id = w.workItemId
         WHERE w.botId=? AND w.account=? AND i.status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})
         ORDER BY w.nextCheck ASC LIMIT ?`,
      )
      .all(scope.botId, scope.account, ...ACTIVE_STATUSES, this.limit.perBot) as (WatchRow & {
      itemTitle: string;
    })[];
    return formatWatchesContext(rows, this.limit.promptChars);
  }
}
