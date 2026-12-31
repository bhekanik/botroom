import { ensureDeliveryReceipts, writeDeliveryReceipt } from '../delivery-receipts.ts';
import type { DatabaseSync } from 'node:sqlite';
import { SLICE_MS, type RunRow } from '../../store/index.ts';
import type { Timestamp } from '../units.ts';

const RUN_OPEN = ['prepared', 'running', 'delivered', 'quiet', 'awaiting_outcome'] as const;
const AWAITING_OUTCOME_RECOVERY_MS = 4 * SLICE_MS;
const SETTLED = ['failed', 'delivered', 'quiet', 'cancelled', 'awaiting_outcome'] as const;
export const scheduleRunTransitions = Object.freeze({
  admit: Object.freeze({ from: RUN_OPEN, to: ['running'] as const }),
  settle: Object.freeze({ from: RUN_OPEN, to: SETTLED }),
  cancel: Object.freeze({ from: [...RUN_OPEN, 'cancelled'] as const, to: ['cancelled'] as const }),
});
export const scheduleDeliveryTransitions = Object.freeze({
  reply: Object.freeze({
    from: ['running', 'ready', 'delivered', 'quiet', 'cancelled', 'awaiting_outcome'] as const,
    to: ['ready'] as const,
  }),
  settle: Object.freeze({ from: ['running', 'ready', 'awaiting_outcome'] as const, to: SETTLED }),
  cancel: Object.freeze({ from: ['running', 'ready'] as const, to: ['cancelled'] as const }),
});
export type ScheduleRunEvent = keyof typeof scheduleRunTransitions;
export type ScheduleRunStatus = (typeof scheduleRunTransitions)[ScheduleRunEvent][
  | 'from'
  | 'to'][number];
export type ScheduleDeliveryEvent = keyof typeof scheduleDeliveryTransitions;
export type ScheduleDeliveryStatus = (typeof scheduleDeliveryTransitions)[ScheduleDeliveryEvent][
  | 'from'
  | 'to'][number];
type TransitionRules = Readonly<
  Record<string, { from: readonly string[]; to: readonly string[] } | undefined>
>;
export type ScheduleRunRow = {
  requestId: string;
  scheduleId: string;
  deliveryChatId: string;
  taskChatId: string;
  account: string;
  scope: string;
  scheduleState: string;
  prompt: string;
  model: string;
  status: ScheduleRunStatus;
  runId: string | null;
  entryId: string | null;
  created: Timestamp;
  delivered: Timestamp | null;
  botId: string;
  chatId: string;
};
export type ScheduleDeliveryRow = {
  runId: string;
  requestId: string;
  botId: string;
  chatId: string;
  status: ScheduleDeliveryStatus;
  piRequestId: string;
  entryId: string | null;
  reply: string | null;
  replyAt: Timestamp | null;
  message: string | null;
  submissionId: string | null;
};
type PreparedRun = Pick<
  ScheduleRunRow,
  | 'requestId'
  | 'scheduleId'
  | 'deliveryChatId'
  | 'taskChatId'
  | 'account'
  | 'scope'
  | 'scheduleState'
  | 'prompt'
> & { model: unknown };
type ColumnValue = string | number | null;

export const SCHEDULE_ELIGIBILITY_GUARDS = Object.freeze([
  'requester',
  'mayRun',
  'notSuppressed',
  'sameScope',
  'sameSchedule',
  'policyAllows',
] as const);
export type ScheduleEligibilityGuard = (typeof SCHEDULE_ELIGIBILITY_GUARDS)[number];
export function scheduleRunEligible<Row extends { status: string }>(
  row: Row | null | undefined,
  closing: unknown,
  guards: Record<ScheduleEligibilityGuard, (row: Row) => unknown>,
): boolean {
  if (!row || row.status === 'cancelled' || row.status === 'failed' || closing) return false;
  try {
    return SCHEDULE_ELIGIBILITY_GUARDS.every((name) => guards[name](row));
  } catch {
    return false;
  }
}

export class ScheduleRuns {
  declare db: DatabaseSync;
  constructor(store: { db: DatabaseSync }) {
    this.db = store.db;
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      ensureDeliveryReceipts(this.db);
      this.db.exec('DROP TABLE IF EXISTS schedule_conversions');
      this.db.exec(`CREATE TABLE IF NOT EXISTS schedule_runs (
        requestId TEXT PRIMARY KEY, scheduleId TEXT NOT NULL, deliveryChatId TEXT NOT NULL,
        taskChatId TEXT NOT NULL UNIQUE, account TEXT NOT NULL, scope TEXT NOT NULL,
        scheduleState TEXT NOT NULL, prompt TEXT NOT NULL, model TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'prepared', runId TEXT, entryId TEXT,
        created INTEGER NOT NULL, delivered INTEGER, botId TEXT NOT NULL, chatId TEXT NOT NULL
      )`);
      this.db.exec(
        'CREATE INDEX IF NOT EXISTS schedule_runs_delivery ON schedule_runs(deliveryChatId,created)',
      );
      this.db.exec(`CREATE TABLE IF NOT EXISTS schedule_deliveries (
        runId TEXT PRIMARY KEY, requestId TEXT NOT NULL, botId TEXT NOT NULL, chatId TEXT NOT NULL,
        status TEXT NOT NULL, piRequestId TEXT NOT NULL UNIQUE, entryId TEXT,
        reply TEXT, replyAt INTEGER, message TEXT, submissionId TEXT
      );
      CREATE INDEX IF NOT EXISTS schedule_deliveries_pending ON schedule_deliveries(status)`);
      if (own) this.db.exec('COMMIT');
    } catch (error) {
      if (own && this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  get(requestId: string): ScheduleRunRow | undefined {
    return this.db.prepare('SELECT * FROM schedule_runs WHERE requestId=?').get(requestId) as
      | ScheduleRunRow
      | undefined;
  }
  forTask(chatId: string): ScheduleRunRow | undefined {
    return this.db.prepare('SELECT * FROM schedule_runs WHERE taskChatId=?').get(chatId) as
      | ScheduleRunRow
      | undefined;
  }
  recentReplies(row: ScheduleRunRow): { at: number; text: string }[] {
    return this.db
      .prepare(`SELECT d.replyAt AS at, substr(d.reply,1,1200) AS text
      FROM schedule_runs s JOIN schedule_deliveries d ON d.requestId=s.requestId
      WHERE s.deliveryChatId=? AND s.scheduleId=? AND s.account=? AND s.scope=? AND s.scheduleState=?
      AND s.created>=? AND s.created<? AND d.status='delivered' AND d.reply IS NOT NULL
      ORDER BY d.replyAt DESC LIMIT 4`)
      .all(
        row.deliveryChatId,
        row.scheduleId,
        row.account,
        row.scope,
        row.scheduleState,
        row.created - 86400000,
        row.created,
      ) as { at: number; text: string }[];
  }
  taskChats(): Set<string> {
    return new Set(
      (
        this.db.prepare('SELECT taskChatId FROM schedule_runs').all() as { taskChatId: string }[]
      ).map((row) => row.taskChatId),
    );
  }
  hasStartedAfter(requestId: string): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM schedule_runs newer JOIN schedule_runs original ON newer.scheduleId=original.scheduleId
      WHERE original.requestId=? AND newer.rowid>original.rowid AND newer.runId IS NOT NULL LIMIT 1`)
      .get(requestId);
  }
  tasksOfSchedule(scheduleId: string): string[] {
    return (
      this.db
        .prepare('SELECT taskChatId FROM schedule_runs WHERE scheduleId=?')
        .all(scheduleId) as Pick<ScheduleRunRow, 'taskChatId'>[]
    ).map((row) => row.taskChatId);
  }
  tasksFor(chatId: string): string[] {
    return (
      this.db
        .prepare(
          'SELECT r.taskChatId FROM schedule_runs r JOIN chats c ON c.id=r.taskChatId WHERE r.deliveryChatId=?',
        )
        .all(chatId) as Pick<ScheduleRunRow, 'taskChatId'>[]
    ).map((row) => row.taskChatId);
  }
  pending(): ScheduleRunRow[] {
    return this.db
      .prepare("SELECT * FROM schedule_runs WHERE status='prepared'")
      .all() as ScheduleRunRow[];
  }
  pendingDeliveries(now = Date.now()): RunRow[] {
    return this.db
      .prepare(
        `SELECT r.* FROM schedule_deliveries d JOIN runs r ON r.id=d.runId
        WHERE d.status IN ('running','ready') OR (d.status='awaiting_outcome' AND r.deadline>? AND EXISTS (
          SELECT 1 FROM schedule_runs s
          WHERE s.requestId=d.requestId AND s.runId=d.runId AND s.status='awaiting_outcome' AND s.created>=?
        )) ORDER BY r.created,r.rowid`,
      )
      .all(now - SLICE_MS, now - AWAITING_OUTCOME_RECOVERY_MS) as RunRow[];
  }
  delivery(runId: string): ScheduleDeliveryRow | undefined {
    return this.db.prepare('SELECT * FROM schedule_deliveries WHERE runId=?').get(runId) as
      | ScheduleDeliveryRow
      | undefined;
  }
  queued(): ScheduleDeliveryRow[] {
    return this.db
      .prepare(
        "SELECT * FROM schedule_deliveries WHERE message IS NOT NULL AND entryId IS NULL AND status IN ('ready','cancelled')",
      )
      .all() as ScheduleDeliveryRow[];
  }
  submitted(runId: string, id: unknown): void {
    this.db
      .prepare('UPDATE schedule_deliveries SET submissionId=? WHERE runId=?')
      .run(JSON.stringify(id), runId);
  }
  placed(runId: string, id: unknown): void {
    this.db
      .prepare('UPDATE schedule_deliveries SET entryId=? WHERE runId=?')
      .run(String(id), runId);
  }
  move(
    table: 'schedule_runs' | 'schedule_deliveries',
    event: ScheduleRunEvent | ScheduleDeliveryEvent,
    to: ScheduleRunStatus | ScheduleDeliveryStatus,
    where: string,
    params: ColumnValue[],
    extra: Record<string, ColumnValue> = {},
  ) {
    const rule = (
      (table === 'schedule_runs'
        ? scheduleRunTransitions
        : scheduleDeliveryTransitions) as TransitionRules
    )[event];
    if (!rule || !rule.to.includes(to)) return 0;
    const columns = Object.keys(extra);
    return this.db
      .prepare(
        `UPDATE ${table} SET status=?${columns.map((column) => `,${column}=?`).join('')} WHERE ${where} AND status IN (${rule.from.map(() => '?').join(',')})`,
      )
      .run(to, ...columns.map((column) => extra[column] as ColumnValue), ...params, ...rule.from)
      .changes;
  }
  prepare(row: PreparedRun): ScheduleRunRow {
    const botId = (
      this.db.prepare('SELECT botId FROM chats WHERE id=?').get(row.deliveryChatId) as {
        botId: string;
      }
    )?.botId;
    this.db
      .prepare(`INSERT INTO schedule_runs
      (requestId,scheduleId,deliveryChatId,taskChatId,account,scope,scheduleState,prompt,model,created,botId,chatId)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        row.requestId,
        row.scheduleId,
        row.deliveryChatId,
        row.taskChatId,
        row.account,
        row.scope,
        row.scheduleState,
        row.prompt,
        JSON.stringify(row.model),
        Date.now(),
        botId,
        row.deliveryChatId,
      );
    return this.get(row.requestId) as ScheduleRunRow;
  }
  admitted(requestId: string, runId: string, supersededRunId: string | null = null): void {
    const row = this.get(requestId);
    if (!row || row.status === 'cancelled' || row.status === 'failed')
      throw new Error('This scheduled occurrence stopped.');
    if (supersededRunId && supersededRunId !== runId)
      this.move(
        'schedule_deliveries',
        'settle',
        'quiet',
        'runId=? AND requestId=? AND message IS NULL',
        [supersededRunId, requestId],
      );
    const inserted = this.db
      .prepare(`INSERT OR IGNORE INTO schedule_deliveries(runId,requestId,botId,chatId,status,piRequestId)
      VALUES (?,?,?,?,'running',?)`)
      .run(runId, requestId, row.botId, row.chatId, `schedule-reply-${runId}`);
    if (inserted.changes)
      this.move('schedule_runs', 'admit', 'running', 'requestId=?', [requestId], { runId });
  }
  reply(
    runId: string,
    message: {
      content: [{ type?: string; text: string }];
      timestamp: Timestamp;
      [field: string]: unknown;
    },
  ): ScheduleDeliveryRow {
    this.move('schedule_deliveries', 'reply', 'ready', 'runId=? AND message IS NULL', [runId], {
      reply: message.content[0].text,
      replyAt: message.timestamp,
      message: JSON.stringify(message),
    });
    return this.delivery(runId) as ScheduleDeliveryRow;
  }
  finish(
    requestId: string,
    status: ScheduleRunStatus,
    entryId: unknown = null,
    runId: string | null = null,
    failure: string | null | undefined = null,
  ): void {
    const placed = entryId === null ? null : String(entryId);
    if (runId)
      this.move('schedule_deliveries', 'settle', status, 'runId=?', [runId], { entryId: placed });
    this.move(
      'schedule_deliveries',
      'settle',
      'quiet',
      'requestId=? AND (? IS NULL OR runId!=?) AND message IS NULL',
      [requestId, runId, runId],
    );
    const moved = this.move(
      'schedule_runs',
      'settle',
      status,
      'requestId=? AND (? IS NULL OR runId=?)',
      [requestId, runId, runId],
      { entryId: placed, delivered: status === 'delivered' ? Date.now() : null },
    );
    if (moved && (status === 'delivered' || status === 'cancelled' || status === 'failed'))
      writeDeliveryReceipt(this.db, {
        source: 'schedule',
        sourceId: requestId,
        chatId: this.get(requestId)?.deliveryChatId ?? null,
        targetEntryId: placed,
        ...(status === 'cancelled'
          ? { failure: 'stopped' }
          : status === 'failed' || failure
            ? { failure: failure ?? 'run_failed' }
            : { result: 'delivered' }),
        now: Date.now(),
      });
  }
  cancelChat(chatId: string, keep: readonly string[] = []): void {
    this.cancel('chatId', chatId, keep);
  }
  cancelSchedule(scheduleId: string): void {
    this.cancel('scheduleId', scheduleId);
  }
  cancel(column: 'chatId' | 'scheduleId', id: string, keep: readonly string[] = []): void {
    const kept = JSON.stringify(keep);
    const scope = `${column}=? AND requestId NOT IN (SELECT value FROM json_each(?))`;
    const open = this.db
      .prepare(
        `SELECT requestId,deliveryChatId FROM schedule_runs WHERE ${scope} AND status IN ('prepared','running','awaiting_outcome')`,
      )
      .all(id, kept) as { requestId: string; deliveryChatId: string }[];
    for (const { requestId, deliveryChatId } of open)
      writeDeliveryReceipt(this.db, {
        source: 'schedule',
        sourceId: requestId,
        chatId: deliveryChatId,
        failure: 'stopped',
        now: Date.now(),
      });
    this.move(
      'schedule_deliveries',
      'cancel',
      'cancelled',
      `requestId IN (SELECT requestId FROM schedule_runs WHERE ${scope})`,
      [id, kept],
    );
    this.move('schedule_runs', 'cancel', 'cancelled', scope, [id, kept]);
  }
}
