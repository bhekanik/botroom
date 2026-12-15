import type { DatabaseSync } from 'node:sqlite';
import {
  T3_CODE_CAPABILITY,
  classifyT3Watch,
  validateT3CodeJob,
} from '../../workers/protocol/t3-code.ts';
import type { T3ThreadSnapshot } from '../../workers/protocol/t3-code.ts';
import { connectorRefusal } from '../connectors/index.ts';
import {
  T3_NOT_AVAILABLE,
  T3_UNTRUSTED_NOTE,
  createT3WatchSchema,
  formatWatchNotification,
  hasT3Access,
  insertT3Watch,
  nextPollDelayMs,
  parseWorkerPayload,
  resolveT3CodeRoute,
} from './t3-code-route.ts';
import type {
  T3CodeCall,
  T3CodeCompletion,
  T3CodeExecution,
  T3CodePrivacy,
  T3CodeToolArgs,
  WatchNotifier,
  WatchRow,
} from './t3-code-route.ts';

export { resolveT3CodeRoute } from './t3-code-route.ts';
export type { T3CodeCall, T3CodeToolArgs, T3CodeWorker } from './t3-code-route.ts';

const WAIT_MS = 45_000;
const POLL_WAIT_MS = 20_000;
const POLL_INTERVAL_MS = 15_000;
const INITIAL_DELAY_MS = 20_000;
const WATCH_TTL_MS = 4 * 60 * 60_000;
const MAX_FAILURES = 10;

export class T3Code {
  declare db: DatabaseSync;
  declare execution: T3CodeExecution;
  declare privacy: T3CodePrivacy;
  declare waitMs: number;
  declare pollWaitMs: number;
  declare pollIntervalMs: number;
  declare now: () => number;
  declare notifier: WatchNotifier | null;
  declare timer: NodeJS.Timeout | null;
  declare polling: boolean;
  declare closed: boolean;
  declare checkSeq: number;

  constructor({
    db,
    execution,
    privacy,
    waitMs = WAIT_MS,
    pollWaitMs = POLL_WAIT_MS,
    pollIntervalMs = POLL_INTERVAL_MS,
    now = Date.now,
  }: {
    db: DatabaseSync;
    execution: T3CodeExecution;
    privacy: T3CodePrivacy;
    waitMs?: number;
    pollWaitMs?: number;
    pollIntervalMs?: number;
    now?: () => number;
  }) {
    this.db = db;
    this.execution = execution;
    this.privacy = privacy;
    this.waitMs = waitMs;
    this.pollWaitMs = pollWaitMs;
    this.pollIntervalMs = pollIntervalMs;
    this.now = now;
    this.notifier = null;
    this.timer = null;
    this.polling = false;
    this.closed = false;
    this.checkSeq = 0;
    createT3WatchSchema(this.db);
  }

  startWatcher(notifier: WatchNotifier): void {
    this.notifier = notifier;
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => {});
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  cancelChat(chatId: string): void {
    this.db
      .prepare(
        "UPDATE t3_thread_watches SET status='cancelled', updatedAt=? WHERE chatId=? AND status IN ('watching','ready')",
      )
      .run(this.now(), chatId);
  }

  watches(chatId?: string): WatchRow[] {
    return (
      chatId
        ? this.db
            .prepare('SELECT * FROM t3_thread_watches WHERE chatId=? ORDER BY createdAt DESC')
            .all(chatId)
        : this.db.prepare('SELECT * FROM t3_thread_watches ORDER BY createdAt DESC').all()
    ) as WatchRow[];
  }

  async run(args: T3CodeToolArgs, { chat, bot, account, taskId, run }: T3CodeCall) {
    const computer =
      typeof args?.computer === 'string' && args.computer.trim() ? args.computer.trim() : undefined;
    if (args?.computer !== undefined && !computer)
      throw new Error('computer must be a non-empty computer name or ID.');
    if (args?.watch !== undefined && typeof args.watch !== 'boolean')
      throw new Error('watch must be a boolean.');
    const watchEnabled = args?.watch !== false;
    const job = validateT3CodeJob(args);
    const refusal = connectorRefusal(this.privacy, { chat, botId: bot.id, account });
    if (refusal)
      return {
        status: 'not_available',
        code: refusal.code,
        message: T3_NOT_AVAILABLE[refusal.code] ?? T3_NOT_AVAILABLE.shared_chat,
      };
    const principals = [...new Set([...(chat.lineage || []), bot.id])];
    const { worker, reason, code } = resolveT3CodeRoute(this.execution.workers(), {
      account,
      principals,
      computer,
    });
    if (!worker) return { status: 'not_available', code: code ?? 'no_t3_code', message: reason };
    const queued = this.execution.submit(
      { kind: 't3_code', workerId: worker.id, ...job },
      {
        botId: bot.id,
        chatId: chat.id,
        requestId: `t3-code-${taskId}`,
        authorizingBotIds: principals,
        deadline: this.now() + this.waitMs + 5000,
        account,
        ...(this.execution.trustOfRoot?.(run?.rootRunId) ?? {}),
      },
    );
    const done = await this.execution.wait(queued.id, this.waitMs);
    if (done?.status === 'waiting_approval')
      return {
        status: 'needs_owner_approval',
        jobId: queued.id,
        notice: 'A permission rule asks before this T3 Code call runs. Nothing ran yet.',
      };
    if (!done || !['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
      try {
        this.execution.cancel(queued.id);
      } catch {}
      return {
        status: 'not_available',
        code: 'no_answer',
        message: `${worker.name} didn’t answer in time, so the T3 Code command didn’t finish.`,
      };
    }
    if (done.status !== 'completed' || done.result?.exitCode !== 0) {
      return {
        status: 'error',
        computer: worker.name,
        error:
          done.result?.error ||
          (typeof done.result?.output === 'string' && done.result.output.trim()
            ? done.result.output.trim().slice(0, 1000)
            : done.reason || 'T3 Code command failed.'),
      };
    }
    const body = parseWorkerPayload(done.result.output);
    if (!body) {
      return {
        status: 'error',
        computer: worker.name,
        error: 'T3 Code returned an unreadable payload.',
      };
    }
    if (job.action === 'list') {
      return {
        status: 'ok',
        action: 'list',
        computer: worker.name,
        threads: body.threads ?? [],
        untrusted: T3_UNTRUSTED_NOTE,
      };
    }
    if (job.action === 'show') {
      return {
        status: 'ok',
        action: 'show',
        computer: worker.name,
        thread: body.thread ?? null,
        messages: body.messages ?? [],
        error: body.error ?? null,
        untrusted: T3_UNTRUSTED_NOTE,
      };
    }
    const thread = body.thread;
    let watchId: string | null = null;
    if (watchEnabled && thread?.threadId && run?.rootRunId) {
      watchId = insertT3Watch(this.db, this.now(), INITIAL_DELAY_MS, WATCH_TTL_MS, {
        thread,
        worker,
        chatId: chat.id,
        botId: bot.id,
        account,
        principals,
        rootRunId: run.rootRunId,
        project: job.action === 'start' ? job.project : null,
        provider: job.action === 'start' ? (job.provider ?? null) : null,
        model: job.action === 'start' ? (job.model ?? null) : null,
        branch: job.action === 'start' ? (job.branch ?? null) : null,
      });
    }
    return {
      status: 'ok',
      action: job.action,
      computer: worker.name,
      watching: watchId !== null,
      ...(watchId ? { watchId } : {}),
      thread: thread ?? null,
      messages: body.messages ?? [],
      error: body.error ?? null,
      untrusted: T3_UNTRUSTED_NOTE,
      ...(watchId
        ? {
            notice:
              'T3 Code is running this thread in the background and Botroom is watching it. Share the thread link now; Botroom will notify you automatically when the thread finishes or needs input.',
          }
        : {}),
    };
  }

  private async deliverReady(watch: WatchRow): Promise<void> {
    if (!this.notifier || !watch.readyContent || !watch.settledKey) return;
    if (!this.notifier.chatExists(watch.chatId)) {
      this.db
        .prepare("UPDATE t3_thread_watches SET status='cancelled', updatedAt=? WHERE id=?")
        .run(this.now(), watch.id);
      return;
    }
    if (await this.notifier.busy(watch.chatId)) {
      this.db
        .prepare('UPDATE t3_thread_watches SET nextCheckAt=?, updatedAt=? WHERE id=?')
        .run(this.now() + 5000, this.now(), watch.id);
      return;
    }
    const claimed = this.db
      .prepare(
        "UPDATE t3_thread_watches SET status='notified', updatedAt=? WHERE id=? AND status='ready'",
      )
      .run(this.now(), watch.id).changes;
    if (!claimed) return;
    try {
      await this.notifier.submit(
        watch.chatId,
        watch.readyContent,
        `t3-watch-${watch.id}-${watch.settledKey}`,
        { rootRunId: watch.rootRunId },
      );
    } catch {
      const failures = watch.failures + 1;
      this.db
        .prepare(
          'UPDATE t3_thread_watches SET status=?, failures=?, nextCheckAt=?, updatedAt=? WHERE id=?',
        )
        .run(
          failures >= 5 ? 'failed' : 'ready',
          failures,
          this.now() + 30_000,
          this.now(),
          watch.id,
        );
    }
  }

  private recordFailure(watch: WatchRow, now: number) {
    const failures = watch.failures + 1;
    this.db
      .prepare(
        'UPDATE t3_thread_watches SET status=?, failures=?, nextCheckAt=?, updatedAt=? WHERE id=?',
      )
      .run(
        failures >= MAX_FAILURES ? 'failed' : 'watching',
        failures,
        now + Math.min(120_000, 20_000 * failures),
        now,
        watch.id,
      );
  }

  private async pollWatch(watch: WatchRow, now: number): Promise<void> {
    const principals = JSON.parse(watch.principals) as string[];
    const worker = this.execution
      .workers()
      .find(
        (candidate) =>
          candidate.id === watch.workerId &&
          candidate.account === watch.account &&
          !candidate.revoked &&
          principals.every((id) => candidate.botIds.includes('*') || candidate.botIds.includes(id)),
      );
    if (
      !worker ||
      !hasT3Access(worker) ||
      !worker.inventory?.capabilities?.includes(T3_CODE_CAPABILITY)
    ) {
      this.db
        .prepare("UPDATE t3_thread_watches SET status='cancelled', updatedAt=? WHERE id=?")
        .run(now, watch.id);
      return;
    }
    if (!worker.online || (worker.activeJobs ?? 0) > 0) {
      this.db
        .prepare('UPDATE t3_thread_watches SET nextCheckAt=?, updatedAt=? WHERE id=?')
        .run(now + (worker.online ? 15_000 : 60_000), now, watch.id);
      return;
    }
    this.checkSeq += 1;
    let done: T3CodeCompletion | null | undefined;
    try {
      const queued = this.execution.submit(
        {
          kind: 't3_code',
          workerId: worker.id,
          action: 'show',
          threadId: watch.threadId,
          messages: 6,
        },
        {
          botId: watch.botId,
          chatId: watch.chatId,
          requestId: `t3-watch-poll-${watch.id}-${this.checkSeq}`,
          authorizingBotIds: principals,
          deadline: now + this.pollWaitMs,
          account: watch.account,
        },
      );
      done = await this.execution.wait(queued.id, this.pollWaitMs);
      if (done && !['completed', 'failed', 'cancelled', 'needs_review'].includes(done.status)) {
        try {
          this.execution.cancel(queued.id);
        } catch {}
        done = null;
      }
    } catch {
      done = null;
    }
    if (!done || done.status !== 'completed' || done.result?.exitCode !== 0)
      return this.recordFailure(watch, now);
    const parsed = parseWorkerPayload(done.result.output);
    if (!parsed?.thread) return this.recordFailure(watch, now);
    const snapshot: T3ThreadSnapshot = {
      thread: parsed.thread,
      messages: parsed.messages ?? [],
      error: parsed.error ?? null,
    };
    const outcome = classifyT3Watch(
      snapshot,
      { previousRunId: watch.previousRunId, startedAt: watch.createdAt },
      this.now(),
    );
    if (outcome.state === 'running') {
      this.db
        .prepare(
          'UPDATE t3_thread_watches SET title=COALESCE(?,title), link=COALESCE(?,link), branch=COALESCE(?,branch), failures=0, nextCheckAt=?, updatedAt=? WHERE id=?',
        )
        .run(
          snapshot.thread.title,
          snapshot.thread.link,
          snapshot.thread.branch,
          this.now() + nextPollDelayMs(this.now() - watch.createdAt),
          this.now(),
          watch.id,
        );
      return;
    }
    const content = formatWatchNotification(watch, snapshot, outcome);
    const settledKey =
      `${outcome.state}-${snapshot.thread.latestRunId ?? snapshot.thread.updatedAt ?? this.now()}`.slice(
        0,
        120,
      );
    this.db
      .prepare(
        "UPDATE t3_thread_watches SET status='ready', settledKey=?, readyContent=?, failures=0, updatedAt=? WHERE id=? AND status='watching'",
      )
      .run(settledKey, content, this.now(), watch.id);
    const updated = this.db.prepare('SELECT * FROM t3_thread_watches WHERE id=?').get(watch.id) as
      | WatchRow
      | undefined;
    if (updated?.status === 'ready') await this.deliverReady(updated);
  }

  async tick(): Promise<void> {
    if (this.closed || this.polling || !this.notifier) return;
    this.polling = true;
    try {
      const due = this.db
        .prepare(
          "SELECT * FROM t3_thread_watches WHERE status IN ('watching','ready') AND nextCheckAt<=? ORDER BY nextCheckAt LIMIT 10",
        )
        .all(this.now()) as WatchRow[];
      for (const watch of due) {
        if (this.closed) break;
        const now = this.now();
        if (watch.expiresAt <= now) {
          this.db
            .prepare("UPDATE t3_thread_watches SET status='expired', updatedAt=? WHERE id=?")
            .run(now, watch.id);
          continue;
        }
        if (!this.notifier.chatExists(watch.chatId)) {
          this.db
            .prepare("UPDATE t3_thread_watches SET status='cancelled', updatedAt=? WHERE id=?")
            .run(now, watch.id);
          continue;
        }
        if (watch.status === 'ready') await this.deliverReady(watch);
        else await this.pollWatch(watch, now);
      }
    } finally {
      this.polling = false;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    while (this.polling) await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
