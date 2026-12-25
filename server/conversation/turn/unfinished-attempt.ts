import type { RunRow, Store } from '../../store/index.ts';

export const RETRY_BY_PERSON: readonly string[] = Object.freeze([
  'failed',
  'interrupted',
  'expired',
]);

export const EARLIER_ATTEMPT_NOTE =
  '<earlier_attempt>\nAn earlier attempt at this request stopped before it finished, after it had started using tools. The person has asked for it again. Look at the earlier steps and their results in this conversation, and check the current state before you repeat a step that sends, creates, changes or pays for something. Reuse what is finished, complete the rest, and answer the whole request.\n</earlier_attempt>';

type Attempt = Pick<RunRow, 'id' | 'requestId'>;

function usedUnsafeTool(store: Pick<Store, 'db'>, rootRunId: string): boolean {
  return !!store.db
    .prepare(
      `SELECT 1 FROM run_tools t WHERE t.rootRunId=?
        AND NOT EXISTS (SELECT 1 FROM run_retry_safe_tools s WHERE s.taskId=t.taskId) LIMIT 1`,
    )
    .get(rootRunId);
}

function attempt(store: Pick<Store, 'db'>, rootRunId: string): Attempt | undefined {
  return store.db.prepare('SELECT id, requestId FROM runs WHERE id=?').get(rootRunId) as
    | Attempt
    | undefined;
}

function unfinishedBefore(store: Pick<Store, 'db'>, current: Attempt): Attempt | undefined {
  if (!current.requestId.startsWith('retry-')) return undefined;
  const earlier = store.db
    .prepare(
      `SELECT r.status, r.rootRunId FROM runs r JOIN runs n ON n.id=?
        WHERE r.chatId=n.chatId AND r.id<>n.id AND r.status<>'unsent'
        AND (r.created<n.created OR (r.created=n.created AND r.rowid<n.rowid))
        ORDER BY r.created DESC, r.rowid DESC LIMIT 1`,
    )
    .get(current.id) as Pick<RunRow, 'status' | 'rootRunId'> | undefined;
  return earlier && RETRY_BY_PERSON.includes(earlier.status)
    ? attempt(store, earlier.rootRunId)
    : undefined;
}

export function startedWork(store: Pick<Store, 'db'>, rootRunId: string): boolean {
  let current = attempt(store, rootRunId);
  while (current) {
    if (usedUnsafeTool(store, current.id)) return true;
    current = unfinishedBefore(store, current);
  }
  return false;
}

export function retriesStartedWork(
  store: Pick<Store, 'db'>,
  run: Pick<RunRow, 'id' | 'rootRunId' | 'requestId'>,
): boolean {
  if (run.id !== run.rootRunId) return false;
  const earlier = unfinishedBefore(store, run);
  return !!earlier && startedWork(store, earlier.id);
}
