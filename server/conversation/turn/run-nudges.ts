import type { RunTrackingDeps, ScheduledTask } from './run-tracking-deps.ts';

export function createRunNudges<Scheduled extends ScheduledTask>(deps: RunTrackingDeps<Scheduled>) {
  const { store, workItems } = deps;
  function available(item: { id: string }, exceptSource?: string): boolean {
    const executions = workItems.executions;
    if (!executions) return false;
    const origin = executions.origin(item.id);
    const roots = new Set<string>();
    if (origin) roots.add(origin.rootRunId);
    for (const binding of executions.runs(item.id)) {
      const run = store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(binding.runId);
      if (run) roots.add(String(run.rootRunId));
    }
    for (const root of roots) {
      if (deps.continuations.open(root) || deps.delegatedRuns?.open(root)) return false;
      const run = store.db.prepare('SELECT chatId FROM runs WHERE id=?').get(root);
      if (run && deps.helpers.waitingFor(String(run.chatId), root)) return false;
      if (
        store.db
          .prepare(`SELECT 1 FROM conversation_requests WHERE runId IN (SELECT id FROM runs WHERE rootRunId=?)
        AND status IN ('draft','pending') UNION ALL
        SELECT 1 FROM conversation_question_answers a JOIN conversation_requests q ON q.id=a.requestId
        WHERE a.rootRunId=? AND q.status='answered' AND q.revision=a.revision AND q.answerRunId=a.answerRunId
        AND (a.deliveryId IS NULL OR EXISTS (SELECT 1 FROM conversation_question_deliveries d WHERE d.id=a.deliveryId AND d.status IN ('pending','invalidated'))) UNION ALL
        SELECT 1 FROM native_continuations WHERE rootRunId=? AND status IN ('observing','pending','submitting','held','needs_review') UNION ALL
        SELECT 1 FROM action_continuations WHERE rootRunId=? AND status IN ('pending','submitting','held') UNION ALL
        SELECT 1 FROM run_follow_through WHERE rootRunId=? AND sourceRunId<>?
        AND status IN ('pending','work_held') LIMIT 1`)
          .get(root, root, root, root, root, exceptSource ?? '')
      )
        return false;
    }
    return !store.db
      .prepare(`SELECT 1 FROM work_item_execution_references e
      JOIN run_follow_through f ON e.reference='slice-'||f.rootRunId||'-after-'||f.sourceRunId
      WHERE e.workItemId=? AND f.sourceRunId<>? AND f.status IN ('pending','work_held') LIMIT 1`)
      .get(item.id, exceptSource ?? '');
  }
  function select(chatId: string, runId: string, account: string, room: boolean): boolean {
    const resumed = workItems.resume(chatId, account, { id: runId, room, eligible: available });
    if (resumed?.action !== 'nudge') return false;
    const executions = workItems.executions;
    if (!executions) return false;
    const root = store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(runId);
    if (!root) return false;
    const selected = executions.capture(resumed.item.id, resumed.item.revision);
    executions.within(selected, () =>
      executions.link(`slice-${root.rootRunId}-after-${runId}`, null),
    );
    return true;
  }
  function ready(sourceRunId: string, reference: string): boolean {
    const target = workItems.nudgeTarget(sourceRunId);
    return (
      !!target &&
      target.status === 'open' &&
      workItems.executions?.resultScope(reference)?.workItemId === target.id &&
      !store.db.prepare('SELECT 1 FROM work_mandates WHERE workItemId=?').get(target.id) &&
      available(target, sourceRunId)
    );
  }
  function record(
    chatId: string,
    run: { id: string; rootRunId: string },
    reason: 'continue' | 'missing_outcome' | 'nudge',
    account: string,
    scope: string | null | undefined,
    stopEpoch: number,
  ): void {
    store.tx(() => {
      if (!scope)
        throw new Error('A private follow-through requires its admitted conversation scope.');
      deps.followThroughs.record({
        sourceRunId: run.id,
        chatId,
        rootRunId: run.rootRunId,
        account,
        scope,
        stopEpoch,
        reason,
      });
      store.finishSlice(run.id);
    });
  }
  return { ready, select, record };
}
