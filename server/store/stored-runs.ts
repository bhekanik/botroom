import { randomUUID } from 'node:crypto';

import { required } from '../access/index.ts';

import {
  decideRunSlice,
  runAtDeadline,
  runSliceTransitions,
  type RunSliceVerdict,
} from './run-slices.ts';

import type { RunRow, RunUsageRow } from './rows.ts';

import type { Store } from './store.ts';

import { marks, SLICE_MS, SLICE_TOOL_CALLS } from './store-limits.ts';

export function storeExpireRuns(store: Pick<Store, 'db'>, now = Date.now()): void {
  const { from, to } = runSliceTransitions.deadline,
    within =
      from.length === 1
        ? `status='${from[0]}'`
        : `status IN (${from.map((state) => `'${state}'`).join(',')})`;
  if (store.db.prepare(`SELECT 1 FROM runs WHERE ${within} AND deadline<=? LIMIT 1`).get(now))
    store.db.prepare(`UPDATE runs SET status=? WHERE ${within} AND deadline<=?`).run(to[0], now);
}

export function storeRunById(store: Pick<Store, 'db'>, id: string): RunRow | undefined {
  const run = store.db.prepare('SELECT * FROM runs WHERE id=?').get(id) as RunRow | undefined;
  return run && runAtDeadline(run, Date.now());
}

export function storeRun(store: Pick<Store, 'db'>, chatId: string): RunRow | undefined {
  return store.db
    .prepare(
      "SELECT * FROM runs WHERE chatId=? AND status='running' AND deadline>? ORDER BY created DESC,rowid DESC LIMIT 1",
    )
    .get(chatId, Date.now()) as RunRow | undefined;
}

export function storeRunningRuns(store: Pick<Store, 'db'>): RunRow[] {
  return store.db.prepare("SELECT * FROM runs WHERE status='running'").all() as RunRow[];
}

export function storeLatestRun(store: Pick<Store, 'db'>, chatId: string): RunRow | undefined {
  const run = store.db
    .prepare(
      "SELECT * FROM runs WHERE chatId=? AND status!='unsent' ORDER BY created DESC,rowid DESC LIMIT 1",
    )
    .get(chatId) as RunRow | undefined;
  return run && runAtDeadline(run, Date.now());
}

export function storeReconcileRuns(
  store: Pick<Store, 'db' | 'finishRun'>,
  activeChatIds: ReadonlySet<string>,
): void {
  for (const run of store.db
    .prepare("SELECT id,chatId,deadline FROM runs WHERE status='running'")
    .all() as Pick<RunRow, 'id' | 'chatId' | 'deadline'>[]) {
    if (run.deadline <= Date.now()) store.finishRun(run.id, 'expired');
    else if (!activeChatIds.has(run.chatId)) store.finishRun(run.id, 'interrupted');
  }
}

export function storeBeginRun(
  store: Pick<Store, 'db' | 'run' | 'onRunChange'>,
  chatId: string,
  requestId: string,
  parentRun: { rootRunId: string; deadline?: number | null } | null = null,
): RunRow {
  required(requestId, 'Request ID', 200);
  const prior = store.db
    .prepare('SELECT * FROM runs WHERE chatId=? AND requestId=?')
    .get(chatId, requestId) as RunRow | undefined;
  if (prior) return prior;
  if (parentRun?.deadline && parentRun.deadline <= Date.now())
    throw new Error('The request this belongs to has run out of time.');
  if (store.run(chatId))
    throw new Error('This chat is already working. Stop it or wait for its reply.');
  const id = randomUUID();
  const now = Date.now();
  store.db
    .prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?)')
    .run(
      id,
      chatId,
      requestId,
      parentRun?.rootRunId || id,
      parentRun?.deadline || now + SLICE_MS,
      runSliceTransitions.begin.to[0],
      now,
    );
  store.db
    .prepare('INSERT INTO run_slices SELECT ?, COUNT(*) FROM runs WHERE rootRunId=? AND chatId=?')
    .run(id, parentRun?.rootRunId || id, chatId);
  store.onRunChange?.(chatId);
  return store.db.prepare('SELECT * FROM runs WHERE id=?').get(id) as RunRow;
}

export function storeReadmitUnsubmitted(
  store: Pick<Store, 'sliceToolCalls' | 'db'>,
  run: RunRow,
  deadline: number,
): RunRow {
  if (
    store.sliceToolCalls(run.id) !== 0 ||
    decideRunSlice('readmitUnsubmitted', run.status, 'running') !== 'applied'
  )
    throw new Error('An unsubmitted slice cannot repeat effects or restore cancelled work.');
  if (deadline <= Date.now() || deadline > Date.now() + SLICE_MS)
    throw new Error('The unsubmitted slice needs a bounded execution window.');
  store.db
    .prepare("UPDATE runs SET status='running',deadline=? WHERE id=? AND status=?")
    .run(deadline, run.id, run.status);
  return store.db.prepare('SELECT * FROM runs WHERE id=?').get(run.id) as RunRow;
}

export function storeAddRunUsage(
  store: Pick<Store, 'db'>,
  runId: string,
  {
    inputTokens = 0,
    outputTokens = 0,
    cacheRead = 0,
    cacheWrite = 0,
  }: { inputTokens?: number; outputTokens?: number; cacheRead?: number; cacheWrite?: number },
): void {
  store.db
    .prepare(`INSERT INTO run_usage(runId,modelCalls,inputTokens,cacheReadTokens,cacheWriteTokens,outputTokens,firstPromptTokens)
      VALUES (?1,1,?2,?3,?4,?5,?2+?3+?4) ON CONFLICT(runId) DO UPDATE SET modelCalls=modelCalls+1, inputTokens=inputTokens+?2,
      cacheReadTokens=cacheReadTokens+?3, cacheWriteTokens=cacheWriteTokens+?4, outputTokens=outputTokens+?5`)
    .run(runId, inputTokens, cacheRead, cacheWrite, outputTokens);
}

export function storeRunUsage(
  store: Pick<Store, 'db'>,
  runId: string | null | undefined,
): RunUsageRow | null {
  return (
    (runId &&
      (store.db
        .prepare(
          'SELECT modelCalls,inputTokens,cacheReadTokens,cacheWriteTokens,outputTokens,firstPromptTokens FROM run_usage WHERE runId=?',
        )
        .get(runId) as RunUsageRow | undefined)) ||
    null
  );
}

export function storeFinishRun(
  store: Pick<Store, 'db' | 'onRunChange'>,
  id: string,
  status: string,
): RunSliceVerdict {
  if (decideRunSlice('finish', 'running', status) === 'refused') return 'refused';
  const { from } = runSliceTransitions.finish;
  const finished = (
    status === 'completed'
      ? store.db
          .prepare(
            `UPDATE runs SET status=? WHERE id=? AND status IN (${marks(from)}) AND deadline>? RETURNING chatId`,
          )
          .get(status, id, ...from, Date.now())
      : store.db
          .prepare(
            `UPDATE runs SET status=? WHERE id=? AND status IN (${marks(from)}) RETURNING chatId`,
          )
          .get(status, id, ...from)
  ) as { chatId: string } | undefined;
  if (!finished) return 'ignored';
  store.onRunChange?.(finished.chatId);
  return 'applied';
}

export function storeFinishSlice(
  store: Pick<Store, 'db' | 'onRunChange'>,
  id: string,
): RunSliceVerdict {
  const { from, to } = runSliceTransitions.finishSlice;
  const finished = store.db
    .prepare(`UPDATE runs SET status=? WHERE id=? AND status IN (${marks(from)}) RETURNING chatId`)
    .get(to[0], id, ...from) as { chatId: string } | undefined;
  if (!finished) return 'ignored';
  store.onRunChange?.(finished.chatId);
  return 'applied';
}

export function storeChargeTool(
  store: Pick<Store, 'run' | 'db' | 'sliceToolCalls' | 'tx'>,
  chatId: string,
  taskId: string,
  { retrySafe = false }: { retrySafe?: boolean } = {},
): RunRow {
  const run = store.run(chatId);
  if (!run) throw new Error('No active run. Submit a new message.');
  if (run.deadline <= Date.now()) throw new Error('Run deadline reached.');
  if (store.db.prepare('SELECT 1 FROM run_tools WHERE taskId=?').get(taskId)) return run;
  if (store.sliceToolCalls(run.id) >= SLICE_TOOL_CALLS)
    throw Object.assign(
      new Error(
        `The ${SLICE_TOOL_CALLS} tool calls of this slice are used. The request is not over: its next slice starts at once, with the same authority and what this conversation holds. End this turn now with one short line on where you are and what comes next. Say nothing to the person about slices.`,
      ),
      { code: 'slice_budget', runId: run.id },
    );
  store.tx(() => {
    store.db.prepare('INSERT INTO run_tools VALUES (?,?)').run(taskId, run.rootRunId);
    if (retrySafe)
      store.db.prepare('INSERT INTO run_retry_safe_tools(taskId) VALUES (?)').run(taskId);
    store.db.prepare('INSERT INTO run_slice_tools VALUES (?,?)').run(taskId, run.id);
  });
  return run;
}

export function storeSliceNumber(store: Pick<Store, 'db'>, runId: string): number {
  return (
    (
      store.db.prepare('SELECT slice FROM run_slices WHERE runId=?').get(runId) as
        | { slice: number }
        | undefined
    )?.slice ?? 1
  );
}

export function storeSliceToolCalls(store: Pick<Store, 'db'>, runId: string): number {
  return (
    store.db.prepare('SELECT COUNT(*) AS n FROM run_slice_tools WHERE runId=?').get(runId) as {
      n: number;
    }
  ).n;
}

export function storeSlicesOf(store: Pick<Store, 'db'>, rootRunId: string): RunRow[] {
  return store.db
    .prepare('SELECT * FROM runs WHERE rootRunId=? ORDER BY created,rowid')
    .all(rootRunId) as RunRow[];
}
