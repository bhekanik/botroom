import { randomUUID } from 'node:crypto';

import type { DatabaseSync } from 'node:sqlite';

import type { Store } from '../store/index.ts';

import type { Dream, DreamJob, DreamReport } from './dream.ts';

import type { DreamAllScope, DreamAllOptions } from './dream-all-options.ts';

import { marks, dreamAllRunTransitions, dreamAllItemTransitions } from './dream-all-state.ts';

import type {
  DreamAllRunRow,
  DreamAllItemRow,
  ItemEvent,
  DreamAllItemStatus,
  RunEvent,
  DreamAllRunStatus,
} from './dream-all-state.ts';

import { dreamAllPreview, dreamAllConfigure, dreamAllNightly } from './dream-all-nightly.ts';

export { dreamAllItemTransitions } from './dream-all-state.ts';

export type { DreamAllRunStatus } from './dream-all-state.ts';

export type { DreamAllItemStatus } from './dream-all-state.ts';

export type { DreamAllOptions } from './dream-all-options.ts';

const CANCELLING = /still cancelling/i;

function requestIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 160)
    throw new Error('A bounded dream request ID is required.');
  return value;
}

export class DreamAll {
  declare store: Store;
  declare db: DatabaseSync;
  declare dream: Dream;
  declare now: () => number;
  declare publish: (type: 'dream.changed', data: { botId?: string; runId: string }) => void;
  declare touch: () => void;
  declare scope: DreamAllScope;
  declare retryMs: number;
  declare retryLimit: number;
  declare active: Map<string, { promise: Promise<void> }>;
  declare closed: boolean;
  constructor(
    store: Store,
    dream: Dream,
    {
      now = Date.now,
      publish = () => {},
      touch = () => {},
      retryMs = 50,
      retryLimit = 600,
      scope = {},
    }: DreamAllOptions = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.dream = dream;
    this.now = now;
    this.publish = publish;
    this.touch = touch;
    this.scope = scope;
    this.retryMs = retryMs;
    this.retryLimit = retryLimit;
    this.active = new Map();
    this.closed = false;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS dream_all_runs(id TEXT PRIMARY KEY,requestId TEXT NOT NULL UNIQUE,account TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,finished INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS dream_all_one_active ON dream_all_runs(status) WHERE status='running';
      CREATE TABLE IF NOT EXISTS dream_all_items(runId TEXT NOT NULL,position INTEGER NOT NULL,botId TEXT NOT NULL,status TEXT NOT NULL,jobId TEXT,reason TEXT,PRIMARY KEY(runId,position));
      CREATE TABLE IF NOT EXISTS dream_all_previews(id TEXT PRIMARY KEY,spec TEXT NOT NULL,bots TEXT NOT NULL,expires INTEGER NOT NULL);`);
    const inFlight = `runId IN (SELECT id FROM dream_all_runs WHERE status IN (${marks(dreamAllRunTransitions.restart.from)}))`;
    for (const [event, to] of [
      ['interrupt', 'interrupted'],
      ['drop', 'not_run'],
    ] as const) {
      this.db
        .prepare(
          `UPDATE dream_all_items SET status=?,reason='restart' WHERE status IN (${marks(dreamAllItemTransitions[event].from)}) AND ${inFlight}`,
        )
        .run(to, ...dreamAllItemTransitions[event].from, ...dreamAllRunTransitions.restart.from);
    }
    this.db
      .prepare(
        `UPDATE dream_all_runs SET status=?,finished=? WHERE status IN (${marks(dreamAllRunTransitions.restart.from)})`,
      )
      .run(
        dreamAllRunTransitions.restart.to[0],
        this.now(),
        ...dreamAllRunTransitions.restart.from,
      );
  }

  bots(account?: string): { id: string }[] {
    return this.scope.bots ? this.scope.bots(account) : this.store.bots();
  }
  chatFor(botId: string, account?: string): { id: string } | null | undefined {
    return this.scope.chatFor
      ? this.scope.chatFor(botId, account)
      : (this.store.chats().find((c) => c.botId === botId && !c.parentId) ?? null);
  }
  accountOf(runId: string): string | undefined {
    return (
      this.db.prepare('SELECT account FROM dream_all_runs WHERE id=?').get(runId) as
        | { account: string }
        | undefined
    )?.account;
  }

  view(id: string) {
    const run = this.db.prepare('SELECT * FROM dream_all_runs WHERE id=?').get(id) as
      | DreamAllRunRow
      | undefined;
    if (!run) return null;
    const items = (
      this.db
        .prepare('SELECT * FROM dream_all_items WHERE runId=? ORDER BY position')
        .all(id) as DreamAllItemRow[]
    ).map((item) => {
      const job = item.jobId ? this.dream.job(item.jobId) : null,
        report: Partial<DreamReport> = job?.report ?? {};
      return {
        botId: item.botId,
        status: item.status,
        reason: item.reason,
        jobId: item.jobId,
        chatId: job?.chatId ?? null,
        summary: job
          ? {
              covered: Array.isArray(report.covered) ? report.covered.length : 0,
              notes: Array.isArray(report.notes) ? report.notes.length : 0,
              resolved: Array.isArray(report.resolved) ? report.resolved.length : 0,
              reason: typeof report.reason === 'string' ? report.reason : null,
            }
          : null,
      };
    });
    return {
      id: run.id,
      requestId: run.requestId,
      status: run.status,
      created: run.created,
      finished: run.finished,
      items,
    };
  }
  current(account?: string) {
    const row = (
      account === undefined
        ? this.db
            .prepare(
              "SELECT id FROM dream_all_runs ORDER BY status='running' DESC,created DESC,rowid DESC LIMIT 1",
            )
            .get()
        : this.db
            .prepare(
              "SELECT id FROM dream_all_runs WHERE account=? ORDER BY status='running' DESC,created DESC,rowid DESC LIMIT 1",
            )
            .get(String(account))
    ) as { id: string } | undefined;
    return row ? this.view(row.id) : null;
  }

  start({ requestId }: { requestId: unknown }, account = 'owner') {
    if (this.closed) throw new Error('Dream service closed.');
    requestIdOf(requestId);
    const prior = this.db
      .prepare('SELECT id FROM dream_all_runs WHERE requestId=?')
      .get(requestId as string) as { id: string } | undefined;
    if (prior) return this.view(prior.id);
    const joined = this.db
      .prepare("SELECT id,account FROM dream_all_runs WHERE status='running'")
      .get() as { id: string; account: string } | undefined;
    if (joined && joined.account !== String(account))
      throw new Error('Dreaming is busy. Try again in a few minutes.');
    if (joined) return this.view(joined.id);
    const bots = this.bots(account);
    if (!bots.length) throw new Error('Create a bot before dreaming.');
    const id = randomUUID();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO dream_all_runs VALUES (?,?,?,?,?,NULL)')
        .run(
          id,
          requestId as string,
          String(account),
          dreamAllRunTransitions.start.to[0],
          this.now(),
        );
      bots.forEach((bot, position) =>
        this.db
          .prepare('INSERT INTO dream_all_items VALUES (?,?,?,?,NULL,NULL)')
          .run(id, position, bot.id, dreamAllItemTransitions.queue.to[0]),
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.changed(null, id);
    const promise = Promise.resolve()
      .then(() => this.drive(id))
      .catch(() => this.finish(id, 'interrupted'))
      .finally(() => {
        this.active.delete(id);
      });
    this.active.set(id, { promise });
    return this.view(id);
  }
  async wait(id: string) {
    await this.active.get(id)?.promise;
    return this.view(id);
  }

  changed(botId: string | null, runId: string): void {
    try {
      this.publish('dream.changed', { ...(botId ? { botId } : {}), runId });
      this.touch();
    } catch {}
  }
  running(id: string): boolean {
    return (
      (
        this.db.prepare('SELECT status FROM dream_all_runs WHERE id=?').get(id) as
          | { status: string }
          | undefined
      )?.status === 'running'
    );
  }
  moveItem(
    runId: string,
    position: number,
    event: ItemEvent,
    status: DreamAllItemStatus,
    patch: { jobId?: string; reason?: string } = {},
  ): boolean {
    const found: { from: readonly string[]; to: readonly DreamAllItemStatus[] } =
      dreamAllItemTransitions[event];
    if (!found?.to.includes(status)) return false;
    const { from } = found;
    return (
      this.db
        .prepare(
          `UPDATE dream_all_items SET status=?,jobId=COALESCE(?,jobId),reason=? WHERE runId=? AND position=? AND status IN (${marks(from)})`,
        )
        .run(status, patch.jobId ?? null, patch.reason ?? null, runId, position, ...from).changes >
      0
    );
  }
  moveRun(id: string, event: RunEvent, status: DreamAllRunStatus): boolean {
    const found: { from: readonly string[]; to: readonly DreamAllRunStatus[] } =
      dreamAllRunTransitions[event];
    if (!found?.to.includes(status)) return false;
    const { from } = found;
    return (
      this.db
        .prepare(
          `UPDATE dream_all_runs SET status=?,finished=? WHERE id=? AND status IN (${marks(from)})`,
        )
        .run(status, this.now(), id, ...from).changes > 0
    );
  }
  dropQueued(runId: string): void {
    const { from, to } = dreamAllItemTransitions.drop;
    this.db
      .prepare(
        `UPDATE dream_all_items SET status=?,reason='stopped' WHERE runId=? AND status IN (${marks(from)})`,
      )
      .run(to[0], runId, ...from);
  }
  finish(id: string, status: DreamAllRunStatus): void {
    this.moveRun(id, 'finish', status);
    this.dropQueued(id);
    this.changed(null, id);
  }

  async drive(id: string): Promise<void> {
    for (const item of this.db
      .prepare('SELECT * FROM dream_all_items WHERE runId=? ORDER BY position')
      .all(id) as DreamAllItemRow[]) {
      if (this.closed || !this.running(id)) break;
      await this.runItem(id, item);
    }
    if (this.closed) return;
    this.finish(id, 'completed');
  }

  async runItem(runId: string, item: DreamAllItemRow): Promise<void> {
    const done = (status: DreamAllItemStatus, patch?: { jobId?: string; reason?: string }) => {
      if (this.moveItem(runId, item.position, 'finish', status, patch))
        this.changed(item.botId, runId);
    };
    if (!this.moveItem(runId, item.position, 'start', 'running')) return;
    const account = this.accountOf(runId);
    if (!this.bots(account).some((b) => b.id === item.botId))
      return done('skipped', { reason: 'bot_removed' });
    const chat = this.chatFor(item.botId, account);
    if (!chat) return done('skipped', { reason: 'no_conversation' });
    if (
      this.db
        .prepare(
          "SELECT 1 FROM dream_jobs WHERE botId=? AND status IN ('running','recovery_waiting')",
        )
        .get(item.botId)
    )
      return done('skipped', { reason: 'already_dreaming' });
    let job;
    try {
      job = await this.startWhenFree(runId, chat.id, item.botId);
    } catch (error) {
      if (!this.running(runId)) return done('stopped', { reason: 'stopped' });
      const gone = !this.bots(this.accountOf(runId)).some((b) => b.id === item.botId);
      return done('failed', {
        reason: gone
          ? 'bot_removed'
          : /policy|authority|eligible/i.test((error as Error | undefined)?.message ?? '')
            ? 'blocked_by_policy'
            : 'could_not_start',
      });
    }
    if (!job) return done('stopped', { reason: 'stopped' });
    this.moveItem(runId, item.position, 'attach', 'running', { jobId: job.id });
    this.changed(item.botId, runId);
    const finished = (await this.dream.wait(job.id)) as DreamJob;
    if (this.closed) return;
    const covered = Array.isArray(finished.report?.covered) ? finished.report.covered.length : 0;
    if (finished.status === 'completed') return done('changed', {});
    if (finished.status === 'no-op')
      return done('nothing_new', { reason: covered ? 'no_change' : 'no_new_entries' });
    if (finished.status === 'stopped') return done('stopped', { reason: 'stopped' });
    return done('failed', {
      reason:
        typeof finished.report?.failure?.category === 'string'
          ? finished.report.failure.category
          : finished.status,
    });
  }

  async startWhenFree(runId: string, chatId: string, botId: string) {
    for (let attempt = 0; ; attempt++) {
      if (this.closed || !this.running(runId)) return null;
      try {
        return this.dream.start({ chatId, requestId: `all:${runId}` });
      } catch (error) {
        if (
          !CANCELLING.test((error as Error | undefined)?.message ?? '') ||
          attempt >= this.retryLimit
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, this.retryMs));
      }
    }
  }

  stop(id: string) {
    const run = this.db.prepare('SELECT status FROM dream_all_runs WHERE id=?').get(id) as
      | { status: string }
      | undefined;
    if (!run) throw new Error('Dream run not found.');
    if (run.status === 'running') {
      this.moveRun(id, 'stop', 'stopped');
      this.dropQueued(id);
      for (const item of this.db
        .prepare("SELECT jobId,botId FROM dream_all_items WHERE runId=? AND status='running'")
        .all(id) as { jobId: string | null; botId: string }[]) {
        if (item.jobId) this.dream.stop(item.jobId);
        this.changed(item.botId, id);
      }
      this.changed(null, id);
    }
    return this.view(id);
  }

  preview(time = '03:00', account?: string) {
    return dreamAllPreview(this, time, account);
  }
  configure(
    input0: { previewId?: unknown; confirmed?: unknown; enabled?: unknown },
    account?: string,
  ) {
    return dreamAllConfigure(this, input0, account);
  }
  nightly(account?: string) {
    return dreamAllNightly(this, account);
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.active.values()].map((a) => a.promise));
  }
}
