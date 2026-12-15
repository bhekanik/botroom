import type { RunRow } from '../../store/index.ts';
import type { ParentRun } from './pi-turn.ts';
import type {
  AdmissionDeps,
  ContinuationRow,
  GroupDelivery,
  ScheduledTask,
} from './admission-types.ts';

export function assertTodoContinuation<
  Scheduled extends ScheduledTask,
  Delivery extends GroupDelivery,
>(
  deps: Pick<AdmissionDeps<Scheduled, Delivery>, 'store' | 'todoOperations'>,
  id: string,
  source: string,
  requestId: string,
) {
  if (source !== 'internal' || !requestId.startsWith('action-result-todo-')) return;
  const operationId = requestId.slice('action-result-todo-'.length);
  const operation = deps.todoOperations.release(operationId);
  const continuation = deps.store.db
    .prepare(
      "SELECT status FROM action_continuations WHERE kind='todo' AND referenceId=? AND chatId=?",
    )
    .get(operationId, id) as Pick<ContinuationRow, 'status'> | undefined;
  if (!operation || operation.chatId !== id || !continuation || continuation.status === 'cancelled')
    throw new Error('To Do result authority changed before delivery.');
}

export function createInputContinuationGuard<
  Scheduled extends ScheduledTask,
  Delivery extends GroupDelivery,
>(
  deps: AdmissionDeps<Scheduled, Delivery>,
  {
    id,
    source,
    requestId,
    parentRun,
  }: { id: string; source: string; requestId: string; parentRun: ParentRun | null },
) {
  const { store, interactions, credentialRequests, scheduleRuns, scheduleEligible, originOf } =
    deps;
  const assertInputContinuation = () => {
    if (source !== 'internal') return null;
    const kind = requestId.startsWith('action-result-intent-')
      ? 'intent'
      : requestId.startsWith('action-result-credential-')
        ? 'credential'
        : requestId.startsWith('action-result-decision-') &&
            parentRun &&
            originOf(parentRun.rootRunId) === 'internal' &&
            store.thread(id)?.kind === 'task'
          ? 'decision'
          : null;
    if (!kind) return null;
    const referenceId = requestId.slice(`action-result-${kind}-`.length);
    if (kind === 'intent') interactions.release(referenceId, id);
    else if (kind === 'credential') credentialRequests.release(referenceId, id);
    const continuation = store.db
      .prepare('SELECT * FROM action_continuations WHERE kind=? AND referenceId=? AND chatId=?')
      .get(kind, referenceId, id) as ContinuationRow | undefined;
    const root =
      continuation &&
      (store.db.prepare('SELECT status FROM runs WHERE id=?').get(continuation.rootRunId) as
        | Pick<RunRow, 'status'>
        | undefined);
    if (
      !continuation ||
      !['pending', 'submitting'].includes(continuation.status) ||
      !root ||
      root.status === 'cancelled' ||
      !parentRun ||
      parentRun.rootRunId !== continuation.rootRunId
    )
      throw new Error('Original input continuation is no longer eligible.');
    const scheduled = scheduleRuns.forTask(id);
    if (scheduled && !scheduleEligible(scheduled))
      throw new Error('This scheduled input no longer belongs to an eligible occurrence.');
    return continuation;
  };

  return assertInputContinuation;
}
