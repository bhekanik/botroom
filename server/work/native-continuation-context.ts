import { envelope } from '../trust/index.ts';
import type { RunRow, Store } from '../store/index.ts';
import type {
  ActionContinuationRow,
  NativeContinuationRow,
  WatchedJob,
} from './continuation-records.ts';
import type { Timestamp } from './units.ts';

export const terminal = new Set(['completed', 'failed', 'cancelled', 'needs_review']);
export function nativeStatus(store: Store, jobId: string): NativeContinuationRow['status'] | null {
  return (
    (
      store.db.prepare('SELECT status FROM native_continuations WHERE jobId=?').get(jobId) as
        | Pick<NativeContinuationRow, 'status'>
        | undefined
    )?.status ?? null
  );
}
export function actionStatus(store: Store, id: string): ActionContinuationRow['status'] | null {
  return (
    (
      store.db.prepare('SELECT status FROM action_continuations WHERE id=?').get(id) as
        | Pick<ActionContinuationRow, 'status'>
        | undefined
    )?.status ?? null
  );
}
export function nativeResultText(job: WatchedJob, describe: (job: WatchedJob) => unknown): string {
  return JSON.stringify(
    describe(job) ?? {
      id: job.id,
      engine: job.input.engine,
      workspaceId: job.input.workspaceId,
      status: job.status,
      reason: job.reason,
      result: job.result,
    },
  );
}
export function continuationNotifications(
  store: Store,
  chatId: string | null | undefined,
): string[] {
  return chatId
    ? (
        store.db
          .prepare(
            "SELECT content FROM native_continuations WHERE chatId=? AND content IS NOT NULL AND status<>'late' UNION ALL SELECT content FROM action_continuations WHERE chatId=? AND content IS NOT NULL LIMIT 100",
          )
          .all(chatId, chatId) as { content: string }[]
      ).map((row) => row.content)
    : [];
}
export const jobSource = (job: WatchedJob) =>
  /^\s*mxr(\s|$)/.test(job.input?.command ?? '')
    ? { kind: 'mail', id: job.id, name: 'Mail', at: Date.now() }
    : { kind: 'command', id: job.id, name: 'Computer', at: Date.now() };

export function nativeDeadline(
  store: Store,
  row: NativeContinuationRow | null | undefined,
  job: WatchedJob | null | undefined,
): Timestamp | null {
  if (!row || !job || row.chatId !== job.chatId) return null;
  const root = store.db.prepare('SELECT * FROM runs WHERE id=?').get(row.rootRunId) as
    | RunRow
    | undefined;
  if (
    !root ||
    root.id !== root.rootRunId ||
    (row.deadline !== null && !Number.isSafeInteger(row.deadline))
  )
    return null;
  const watching =
    row.deadline === null
      ? []
      : (store.db
          .prepare('SELECT * FROM runs WHERE rootRunId=? AND deadline=?')
          .all(row.rootRunId, row.deadline) as RunRow[]);
  const slice = (watching.length ? watching : [root]) as [RunRow, ...RunRow[]];
  if (
    slice.some((run) => ['cancelled', 'stopped', 'expired'].includes(run.status)) ||
    !Number.isSafeInteger(slice[0].deadline)
  )
    return null;
  const deadline = Math.min(slice[0].deadline, row.deadline ?? slice[0].deadline);
  return deadline > Date.now() ? deadline : null;
}

export function lateContent(
  job: WatchedJob,
  text: string,
  { stopped = false }: { stopped?: boolean } = {},
): string {
  const what = `${job.input.kind === 'agent' ? 'Native' : 'Worker'} job ${job.id}`;
  const lead = !stopped
    ? `${what} settled after its request ended (${job.status}).`
    : job.status === 'cancelled' && !job.dispatchedAt
      ? `${what} was stopped by the person before it ran, so it did not run. Any approval card for it is cancelled; do not tell them to decide it.`
      : `${what} was stopped by the person while it was running (${job.status}); whether it had any effect is not known.`;
  return `${lead}\n${envelope(job.input.kind === 'agent' ? 'native_agent' : 'job_status', text, { cap: 4000 })}`;
}
