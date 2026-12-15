import { randomUUID } from 'node:crypto';
import { writeDeliveryReceipt, ensureDeliveryReceipts } from './delivery-receipts.ts';
import { initializeWakeRuns } from './wake-schema.ts';
import { needsPerson, silentOk, withoutHandoffTail } from './silent-ok.ts';
import { wakeTasksFor } from './wake-threads.ts';
import { changeResultText, deferWorkWakeIfBlocked, wakeResultText } from './wake-guards.ts';
import { heartbeatTasksFor } from './heartbeat/heartbeat-threads.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { DueWatch, WatchedItem, WorkWatch, WorkWatches } from './watches.ts';
import type { RunOutcomeRow, WorkItem } from './work-items.ts';
import type { Clock, Milliseconds, Timestamp } from './units.ts';
import type { ItemExecutions } from './item-executions.ts';

const MAX_PER_TICK = 5;
const FAILURE_BACKOFF_MS = 15 * 60_000;

export const wakeRunTransitions = Object.freeze({
  claim: Object.freeze({ from: Object.freeze([]), to: 'pending' }),
  start: Object.freeze({ from: Object.freeze(['pending']), to: 'running' }),
  deliver: Object.freeze({ from: Object.freeze(['running']), to: 'delivered' }),
  record: Object.freeze({ from: Object.freeze(['running']), to: 'recorded' }),
  fail: Object.freeze({ from: Object.freeze(['running']), to: 'failed' }),
  interrupt: Object.freeze({ from: Object.freeze(['pending', 'running']), to: 'failed' }),
});
export type WakeRunEvent = keyof typeof wakeRunTransitions;
export type DeliveredWake = {
  id: string;
  content: string;
  reply: string | null;
  at: Timestamp;
};
export type WakeResult = {
  deskChatId?: string | null;
  taskChatId?: string | null;
  runId?: string | null;
  outcome?: RunOutcomeRow | null;
  text?: string;
  error?: string;
  inConversation?: boolean;
  hold?: boolean;
};
type WakeItem = Pick<WorkItem, 'id' | 'title' | 'botId' | 'account'>;
export type ChangedWatch = WorkWatch & { fingerprint: string | null };
type RunWatchWake = (
  item: WatchedItem,
  watch: ChangedWatch,
) => Promise<WakeResult | null | undefined>;
type WakeWatches = Pick<
  WorkWatches,
  'due' | 'probe' | 'failed' | 'checked' | 'rowForItem' | 'present'
>;
type WakeWork = {
  executions?: ItemExecutions;
  due(now: Timestamp, limit: number): WorkItem[];
  deferWake(id: string, dueAt: Timestamp, nextAt: Timestamp, now: Timestamp): unknown;
  clearDue(id: string, dueAt: Timestamp, now: Timestamp): unknown;
};
type WakeOptions = {
  runWake: (item: WorkItem) => Promise<WakeResult | null | undefined>;
  watches?: WakeWatches | null;
  runWatchWake?: RunWatchWake | null;
  arrivals?: { tick(): Promise<void> } | null;
  webhooks?: { tick(): Promise<void> } | null;
  heartbeats?: { tick(): Promise<void> } | null;
  quietDefer?: (botId: string, account: string, at: Timestamp) => Timestamp | null;
  spendBlocked?: (botId: string, account: string) => boolean;
  delivered?: (id: string, item: WakeItem, content: string, result: WakeResult) => void;
  runFailure?: (runId: string) => { kind: string } | null;
  now?: Clock;
  intervalMs?: Milliseconds;
  log?: (text: string) => void;
};
type WatchingWake = Wake & { watches: WakeWatches; runWatchWake: RunWatchWake };
type Thrown = { message?: unknown } | null | undefined;
const INTERRUPTED = 'Botroom restarted while this wake was running.';
const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');
const RESULT_COLUMNS = Object.freeze([
  'deskChatId',
  'taskChatId',
  'runId',
  'content',
  'reply',
  'error',
]);

export class Wake {
  declare store: { db: DatabaseSync };
  declare db: DatabaseSync;
  declare work: WakeWork;
  declare runWake: WakeOptions['runWake'];
  declare watches: WakeWatches | null;
  declare runWatchWake: RunWatchWake | null;
  declare arrivals: { tick(): Promise<void> } | null;
  declare webhooks: { tick(): Promise<void> } | null;
  declare heartbeats: { tick(): Promise<void> } | null;
  declare quietDefer?: WakeOptions['quietDefer'];
  declare spendBlocked?: WakeOptions['spendBlocked'];
  declare now: Clock;
  declare log: (text: string) => void;
  declare delivered: (id: string, item: WakeItem, content: string, result: WakeResult) => void;
  declare runFailure: (runId: string) => { kind: string } | null;
  declare closed: boolean;
  declare busy: boolean;
  declare timer: NodeJS.Timeout;
  constructor(
    store: { db: DatabaseSync },
    work: WakeWork,
    {
      runWake,
      watches = null,
      runWatchWake = null,
      arrivals = null,
      webhooks = null,
      heartbeats = null,
      quietDefer,
      spendBlocked,
      delivered = () => {},
      runFailure = () => null,
      now = Date.now,
      intervalMs = 60_000,
      log = () => {},
    }: WakeOptions,
  ) {
    this.store = store;
    this.db = store.db;
    this.work = work;
    this.runWake = runWake;
    this.watches = watches;
    this.runWatchWake = runWatchWake;
    this.arrivals = arrivals;
    this.webhooks = webhooks;
    this.heartbeats = heartbeats;
    this.quietDefer = quietDefer;
    this.spendBlocked = spendBlocked;
    this.now = now;
    this.log = log;
    this.delivered = delivered;
    this.runFailure = runFailure;
    this.closed = false;
    this.busy = false;
    ensureDeliveryReceipts(this.db);
    initializeWakeRuns(this.db);
    this.recoverInterrupted();
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
  }

  close(): void {
    this.closed = true;
    clearInterval(this.timer);
  }

  recoverInterrupted(): void {
    const rows = this.db
      .prepare(
        `SELECT id,workItemId,dueAt,trigger FROM wake_runs WHERE status IN (${marks(wakeRunTransitions.interrupt.from)})`,
      )
      .all(...wakeRunTransitions.interrupt.from) as {
      id: string;
      workItemId: string;
      dueAt: Timestamp;
      trigger: string;
    }[];
    for (const row of rows) {
      if (!this.advance(row.id, 'interrupt', { error: INTERRUPTED })) continue;
      if (row.trigger === 'due')
        this.work.deferWake(row.workItemId, row.dueAt, this.now() + FAILURE_BACKOFF_MS, this.now());
    }
  }

  hookFailed(item: { title: string }, what: string, error: unknown): void {
    this.log(
      `Wake for "${item.title}" was stored, but ${what} failed: ${String((error as Thrown)?.message || error).slice(0, 300)}`,
    );
  }

  tasksFor(deskChatId: string): string[] {
    return [...wakeTasksFor(this.db, deskChatId), ...heartbeatTasksFor(this.db, deskChatId)];
  }

  deliveredEntries(chatId: string | null | undefined): DeliveredWake[] {
    if (!chatId) return [];
    const rows = this.db
      .prepare(
        `SELECT w.id, w.content, w.reply, COALESCE(r.createdAt, w.created) AS at
         FROM wake_runs w
         LEFT JOIN delivery_receipts r ON r.source='wake' AND r.sourceId=w.id
         WHERE w.deskChatId=? AND w.content IS NOT NULL AND w.status='delivered'
         ORDER BY COALESCE(r.createdAt, w.created), w.created`,
      )
      .all(chatId) as { id: string; content: string; reply: string | null; at: Timestamp }[];
    return rows.map((row) => ({
      id: row.id,
      content: row.content,
      reply: row.reply || null,
      at: row.at,
    }));
  }

  notifications(chatId: string | null | undefined): string[] {
    return this.deliveredEntries(chatId).map((row) => row.content);
  }

  replies(chatId: string | null | undefined): (string | null)[] {
    return this.deliveredEntries(chatId).map((row) => row.reply);
  }

  notificationIds(chatId: string | null | undefined): string[] {
    return this.deliveredEntries(chatId).map((row) => `result-wake-${row.id}`);
  }

  async tick(): Promise<void> {
    if (this.closed || this.busy) return;
    this.busy = true;
    try {
      for (const item of this.work.due(this.now(), MAX_PER_TICK)) {
        if (this.closed) break;
        await this.wake(item);
      }
      if (this.watches && this.runWatchWake) {
        for (const check of this.watches.due(this.now())) {
          if (this.closed) break;
          await (this as WatchingWake).checkWatch(check);
        }
      }
      await this.arrivals?.tick();
      await this.webhooks?.tick();
      void this.heartbeats?.tick();
    } catch (error) {
      this.log(`Wake loop: ${String((error as Error).message).slice(0, 300)}`);
    } finally {
      this.busy = false;
    }
  }

  async checkWatch(this: WatchingWake, { watch, item }: DueWatch): Promise<void> {
    const scope = this.work.executions?.capture(item.id, item.revision);
    let probe;
    try {
      probe = await this.watches.probe(watch.url, {
        etag: watch.etag ?? null,
        lastModified: watch.lastModified ?? null,
      });
    } catch (error) {
      try {
        this.work.executions?.assert(scope);
      } catch {
        return;
      }
      const failed = this.watches.failed(watch, (error as Thrown)?.message ?? error);
      this.log(
        `Watch for "${item.title}" failed (${failed?.failures ?? 1}): ${String((error as Thrown)?.message ?? error).slice(0, 300)}`,
      );
      return;
    }
    try {
      this.work.executions?.assert(scope);
    } catch {
      return;
    }
    const outcome = this.watches.checked(watch, probe);
    if (!outcome.changed) return;
    await this.changeWake(item);
  }

  async changeWake(this: WatchingWake, item: WatchedItem): Promise<void> {
    const row = this.watches.rowForItem(item.id);
    if (!row) return;
    const watch = this.watches.present(row);
    const id = this.claim({
      item,
      dueAt: watch.lastChanged ?? this.now(),
      trigger: 'watch',
      watchId: watch.id,
      fingerprint: row.fingerprint,
    });
    if (!id) return;
    let result: WakeResult | null | undefined;
    try {
      result = await this.runWatchWake(item, { ...watch, fingerprint: row.fingerprint });
      if (!result || result.error)
        throw new Error(result?.error || 'The change wake returned no result.');
      const content = changeResultText(item, watch, result);
      const quiet = quietWake(result);
      if (this.settle(id, quiet ? 'record' : 'deliver', result, content) && !quiet) {
        try {
          this.delivered(id, item, content, result);
        } catch (error) {
          this.hookFailed(item, 'its notification', error);
        }
      }
    } catch (error) {
      const message = String((error as Thrown)?.message || error).slice(0, 800);
      this.advance(id, 'fail', { error: message }, this.failureOf(result));
      this.log(`Change wake for "${item.title}" failed: ${message}`);
    }
  }

  async wake(item: WorkItem): Promise<void> {
    const dueAt = item.nextActionAt as Timestamp;
    if (!Number.isSafeInteger(dueAt)) return;
    const guard = deferWorkWakeIfBlocked({
      db: this.db,
      botId: item.botId,
      account: item.account,
      now: this.now(),
      quietDefer: this.quietDefer,
      spendBlocked: this.spendBlocked,
    });
    if (guard.blocked) {
      this.work.deferWake(item.id, dueAt, guard.deferUntil, this.now());
      return;
    }
    const id = this.claim({ item, dueAt, trigger: 'due' });
    if (!id) return;
    let result: WakeResult | null | undefined;
    try {
      result = await this.runWake(item);
      if (!result || result.error) throw new Error(result?.error || 'The wake returned no result.');
      const content = wakeResultText(item, result);
      const quiet = result.inConversation === true || quietWake(result);
      if (!this.settle(id, quiet ? 'record' : 'deliver', result, content)) return;
      try {
        if (!quiet) this.delivered(id, item, content, result);
      } catch (error) {
        this.hookFailed(item, 'its notification', error);
      }
      try {
        if (result.hold) this.work.clearDue(item.id, dueAt, this.now());
        else this.afterOutcome(item, dueAt, result.outcome);
      } catch (error) {
        this.hookFailed(item, 'setting its next due time', error);
      }
    } catch (error) {
      const message = String((error as Thrown)?.message || error).slice(0, 800);
      this.advance(id, 'fail', { error: message }, this.failureOf(result));
      this.work.deferWake(item.id, dueAt, this.now() + FAILURE_BACKOFF_MS, this.now());
      this.log(`Wake for "${item.title}" failed: ${message}`);
    }
  }

  claim({
    item,
    dueAt,
    trigger,
    watchId = null,
    fingerprint = null,
  }: {
    item: WakeItem;
    dueAt: Timestamp;
    trigger: 'due' | 'watch';
    watchId?: string | null;
    fingerprint?: string | null;
  }): string | null {
    const id = randomUUID();
    const inserted =
      trigger === 'watch'
        ? this.db
            .prepare(`INSERT OR IGNORE INTO wake_runs (id,workItemId,botId,account,dueAt,status,created,trigger,watchId,fingerprint)
        VALUES (?,?,?,?,?,?,?,'watch',?,?)`)
            .run(
              id,
              item.id,
              item.botId ?? '',
              item.account ?? '',
              dueAt,
              wakeRunTransitions.claim.to,
              this.now(),
              watchId,
              fingerprint,
            )
        : this.db
            .prepare(
              `INSERT OR IGNORE INTO wake_runs (id,workItemId,botId,account,dueAt,status,created) VALUES (?,?,?,?,?,?,?)`,
            )
            .run(
              id,
              item.id,
              item.botId ?? '',
              item.account ?? '',
              dueAt,
              wakeRunTransitions.claim.to,
              this.now(),
            );
    return inserted.changes && this.advance(id, 'start') ? id : null;
  }

  settle(id: string, event: 'record' | 'deliver', result: WakeResult, content: string): boolean {
    return this.advance(id, event, {
      deskChatId: result.deskChatId ?? null,
      taskChatId: result.taskChatId ?? null,
      runId: result.runId ?? null,
      content: content.slice(0, 8000),
      reply: wakeReply(result),
      error: null,
    });
  }

  failureOf(result: WakeResult | null | undefined): string {
    return (result?.runId ? this.runFailure(result.runId)?.kind : null) ?? 'run_failed';
  }

  receipt(id: string, event: WakeRunEvent, failure: string | undefined): void {
    if (event !== 'deliver' && event !== 'fail' && event !== 'interrupt') return;
    const row = this.db.prepare('SELECT deskChatId FROM wake_runs WHERE id=?').get(id) as {
      deskChatId: string | null;
    };
    writeDeliveryReceipt(this.db, {
      source: 'wake',
      sourceId: id,
      chatId: row?.deskChatId ?? null,
      ...(event === 'deliver' ? { result: 'delivered' } : { failure: failure ?? null }),
      now: this.now(),
    });
  }

  advance(
    id: string,
    event: WakeRunEvent,
    fields: Record<string, string | null> = {},
    failure?: string,
  ): boolean {
    const rule = wakeRunTransitions[event];
    if (!rule?.from.length) return false;
    const columns = Object.keys(fields);
    if (columns.some((column) => !RESULT_COLUMNS.includes(column)))
      throw new TypeError('Unsupported wake column.');
    const changed = this.db
      .prepare(
        `UPDATE wake_runs SET status=?${columns.map((column) => `,${column}=?`).join('')} WHERE id=? AND status IN (${marks(rule.from)})`,
      )
      .run(
        rule.to,
        ...columns.map((column) => fields[column] as string | null),
        id,
        ...rule.from,
      ).changes;
    if (changed > 0) this.receipt(id, event, failure);
    return changed > 0;
  }

  afterOutcome(
    item: { id: string },
    dueAt: Timestamp,
    outcome: RunOutcomeRow | null | undefined,
  ): void {
    if (!outcome) {
      this.work.deferWake(item.id, dueAt, this.now() + FAILURE_BACKOFF_MS, this.now());
      return;
    }
    if (outcome.wakeAt) return;
    if (outcome.outcome === 'continue') {
      this.work.deferWake(item.id, dueAt, this.now() + FAILURE_BACKOFF_MS, this.now());
      return;
    }
    if (['wait', 'ask', 'blocked'].includes(outcome.outcome))
      this.work.clearDue(item.id, dueAt, this.now());
  }
}

export function quietWake(result: WakeResult): boolean {
  return silentOk(result.text)
    ? !needsPerson(result.outcome)
    : !result.text?.trim() && result.outcome?.outcome === 'wait';
}

export function wakeReply(result: WakeResult): string | null {
  const own = silentOk(result.text) ? '' : String(result.text ?? '').trim();
  const text =
    (result.outcome ? withoutHandoffTail(own) : own) || String(result.outcome?.reason ?? '').trim();
  return text ? text.slice(0, 8000) : null;
}
