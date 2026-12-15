import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { envelope } from '../../trust/index.ts';
import { z } from 'zod';
import type {
  ConversationRequests,
  PiStorage,
  FollowThroughScope,
  AnsweredQuestion,
  QuestionDelivery,
  Submit,
  ConversationRecord,
  ParentRun,
} from '../../conversation/index.ts';
import type { Store, RunRow } from '../../store/index.ts';
import type { FollowThroughs, ItemExecutions } from '../../work/index.ts';

type Dependencies = {
  store: Store;
  requests: ConversationRequests;
  admissions: FollowThroughs;
  piStorage: PiStorage;
  trackedRuns: { has(runId: string): boolean };
  submissionStarts: { has(chatId: string): boolean };
  isBusy(chatId: string): Promise<boolean>;
  followThroughScopes: Map<string, FollowThroughScope>;
  executions: ItemExecutions;
  submit: Submit;
  closing(): boolean;
  record: Pick<ConversationRecord, 'result'>;
  modelFallback: {
    attempts(runId: string): { outcome: string; provider: string; model: string }[];
  };
};
class QuestionAuthorityChanged extends Error {}

export function questionContinuationContent(answers: readonly AnsweredQuestion[]): string {
  return `Botroom question continuation of the original request, not a new request. The owner supplied the missing task data. Continue the exact original task once. Reconcile existing results first and reuse finished artifacts. Do not repeat effects or ask for the same answer again. If this work is already finished, do not repeat its result. These answers do not grant consent or wider authority. Follow explicit changes or cancellation. Record run_outcome with checked evidence or the real remaining dependency.\n${envelope('answered questions', JSON.stringify(answers.map((answer) => ({ requestId: answer.requestId, answer: answer.answerQuote }))))}`;
}

export function wireQuestionResumptions(deps: Dependencies): void {
  const { store, requests, admissions, piStorage, executions } = deps;
  const owner = requests.resumptions;
  const runOf = (id: string): RunRow | undefined => {
    const row = store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(id);
    if (!row) return undefined;
    return store.slicesOf(z.string().parse(row.rootRunId)).find((run) => run.id === id);
  };
  let closed = false;
  let working: Promise<void> | null = null;
  const current = (answers: readonly AnsweredQuestion[]) => {
    const first = answers[0];
    if (
      !first ||
      !owner.current(answers) ||
      !requests.canTrack(first.chatId, admissions.original(first.questionRunId)?.account)
    )
      throw new QuestionAuthorityChanged('The answered question changed or is no longer private.');
    const original = admissions.original(first.questionRunId);
    if (!original)
      throw new QuestionAuthorityChanged(
        'The original question has no retained private admission.',
      );
    admissions.assertCurrent(original);
    return original;
  };
  const authorityState = (
    answers: readonly AnsweredQuestion[],
  ): 'current' | 'changed' | 'unavailable' => {
    try {
      current(answers);
      return 'current';
    } catch (error) {
      return error instanceof QuestionAuthorityChanged ||
        (error instanceof Error &&
          'code' in error &&
          error.code === 'original_private_admission_changed')
        ? 'changed'
        : 'unavailable';
    }
  };
  async function advance(answers: AnsweredQuestion[]): Promise<void> {
    const anchored = answers.find((answer) => answer.deliveryId !== null);
    if (anchored && answers[0] !== anchored)
      answers = [anchored, ...answers.filter((answer) => answer !== anchored)];
    const first = answers[0];
    if (!first || closed || deps.closing()) return;
    let delivery: QuestionDelivery | undefined;
    let attempted = false;
    try {
      const original = current(answers);
      for (const answer of answers) {
        const run = runOf(answer.answerRunId);
        if (!run || deps.trackedRuns.has(run.id) || run.status === 'running') return;
        const receipt = await piStorage.submissionByRequest(
          answer.chatId,
          answer.answerRequestId,
          ctx,
        );
        if (!receipt || !['done', 'unanswered'].includes(receipt.status ?? '')) return;
        if (closed || deps.closing()) return;
        current(answers);
      }
      const latest = store
        .slicesOf(first.rootRunId)
        .filter((run) => run.chatId === first.chatId)
        .at(-1);
      if (!latest) return;
      const existing = first.deliveryId && owner.getDelivery(first.deliveryId);
      delivery = existing || owner.delivery(answers, latest.id);
      if (!['pending', 'invalidated'].includes(delivery.status)) return;
      const accepted = await piStorage.submissionByRequest(first.chatId, delivery.requestId, ctx);
      if (closed || deps.closing()) return;
      current(answers);
      if (delivery.status === 'invalidated') {
        if (
          !accepted &&
          (deps.submissionStarts.has(first.chatId) || (await deps.isBusy(first.chatId)))
        )
          return;
        if (closed || deps.closing()) return;
        current(answers);
        owner.reconcileInvalidated(delivery, !!accepted);
        return;
      }
      if (accepted) {
        owner.close(delivery, 'delivered');
        return;
      }
      delivery = owner.delivery(answers, delivery.afterRunId);
      const binding = executions.forRun(first.questionRunId);
      const state = binding && executions.state(binding.workItemId);
      if (state && ['pausing', 'paused'].includes(state.status)) return;
      if (state && ['done', 'cancelled'].includes(state.status)) {
        owner.close(delivery, 'completed');
        return;
      }
      const latestOutcome = store.db
        .prepare(`SELECT o.outcome FROM run_outcomes o JOIN runs r ON r.id=o.runId
        WHERE r.rootRunId=? AND r.chatId=? ORDER BY o.created DESC,o.rowid DESC LIMIT 1`)
        .get(first.rootRunId, first.chatId);
      if (latestOutcome?.outcome === 'done') {
        owner.close(delivery, 'completed');
        return;
      }
      if (
        store.db
          .prepare(`SELECT 1 FROM conversation_requests q JOIN runs r ON r.id=q.runId
        WHERE r.rootRunId=? AND q.status IN ('draft','pending')`)
          .get(first.rootRunId)
      )
        return;
      const requestId = delivery.requestId;
      let attempt = store
        .slicesOf(first.rootRunId)
        .find((run) => run.chatId === first.chatId && run.requestId === requestId);
      if (latest.id !== delivery.afterRunId && latest.id !== attempt?.id) {
        owner.close(delivery, 'superseded');
        return;
      }
      if (deps.submissionStarts.has(first.chatId) || (await deps.isBusy(first.chatId))) return;
      if (closed || deps.closing()) return;
      current(answers);
      if (
        store.db
          .prepare("SELECT 1 FROM run_follow_through WHERE rootRunId=? AND status='pending'")
          .get(first.rootRunId)
      ) {
        owner.close(delivery, 'coalesced');
        return;
      }
      const attemptBinding = attempt && executions.forRun(attempt.id);
      if (
        attempt &&
        binding &&
        attemptBinding &&
        executions.generation(binding.workItemId) > attemptBinding.generation
      ) {
        if (store.sliceToolCalls(attempt.id) !== 0)
          throw new Error('An earlier question continuation has uncertain effects.');
        delivery = owner.retarget(delivery, attempt, executions.generation(binding.workItemId));
        attempt = undefined;
      }
      if (attempt) store.readmitUnsubmitted(attempt, attempt.deadline);
      const modelRow = store.db
        .prepare('SELECT provider,model FROM input_receipts WHERE runId=?')
        .get(first.questionRunId);
      if (!modelRow) throw new Error('The original question has no admitted model.');
      const answeredModel = deps.modelFallback
        .attempts(first.questionRunId)
        .findLast((attempt) => attempt.outcome === 'answered');
      const model = z
        .object({ provider: z.string(), model: z.string() })
        .parse(answeredModel ?? modelRow);
      const questionRun = runOf(first.questionRunId);
      if (!questionRun) throw new Error('The original question is unavailable.');
      for (const row of store.db
        .prepare(
          'SELECT DISTINCT rootRunId FROM runs WHERE chatId=? AND created>=? AND rootRunId<>?',
        )
        .all(first.chatId, questionRun.created, first.rootRunId)) {
        const labels = store.readLabels(z.string().parse(row.rootRunId));
        if (labels) store.markLabels(first.rootRunId, labels);
      }
      const workExecution = binding ? executions.capture(binding.workItemId) : undefined;
      const parent: ParentRun = { rootRunId: first.rootRunId };
      if (delivery.deadline !== null) parent.deadline = delivery.deadline;
      const deliveryId = delivery.id;
      deps.followThroughScopes.set(delivery.requestId, {
        chatId: first.chatId,
        rootRunId: first.rootRunId,
        afterRunId: delivery.afterRunId,
        scope: original.scope,
      });
      try {
        attempted = true;
        await deps.submit(
          first.chatId,
          questionContinuationContent(answers),
          delivery.requestId,
          parent,
          {
            source: 'internal',
            account: original.account,
            model,
            endedSlice: delivery.afterRunId,
            workExecution,
            onAdmitted: () => {
              current(answers);
              if (owner.getDelivery(deliveryId).status !== 'pending')
                throw new Error('The answered question changed before admission.');
            },
          },
        );
        owner.close(delivery, 'delivered');
      } finally {
        deps.followThroughScopes.delete(delivery.requestId);
      }
    } catch (error) {
      if (closed || deps.closing()) return;
      let state = authorityState(answers);
      if (state === 'unavailable') return;
      if (state === 'current') {
        if (
          !attempted ||
          deps.submissionStarts.has(first.chatId) ||
          (await deps.isBusy(first.chatId).catch(() => true))
        )
          return;
        if (closed || deps.closing()) return;
        state = authorityState(answers);
        if (state === 'unavailable') return;
      }
      const valid = state === 'current';
      if (
        valid &&
        executions.forRun(first.questionRunId) &&
        ['pausing', 'paused'].includes(
          executions.state(executions.forRun(first.questionRunId)!.workItemId)?.status ?? '',
        )
      )
        return;
      delivery ??= owner.delivery(answers, first.questionRunId);
      if (owner.getDelivery(delivery.id).status === 'invalidated') {
        const survivors = owner.pending().filter((answer) => answer.deliveryId === delivery!.id);
        if (survivors.length && authorityState(survivors) !== 'changed') return;
      }
      owner.close(delivery, valid ? 'failed' : 'cancelled');
      if (valid)
        deps.record.result(first.chatId, {
          id: `question-resume-failed-${delivery.id}`,
          origin: 'wake',
          runId: first.questionRunId,
          text: 'I could not resume the original task after your answer. Its existing results remain in this conversation. The task is not confirmed done.',
        });
      store.log(
        first.chatId,
        'error',
        `The answered question could not resume its original request: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const tick = (): Promise<void> => {
    if (working) return working;
    const pass = (async () => {
      const roots = new Map<string, AnsweredQuestion[]>();
      for (const answer of owner.pending())
        roots.set(answer.rootRunId, [...(roots.get(answer.rootRunId) ?? []), answer]);
      for (const answers of roots.values()) await advance(answers);
    })().finally(() => {
      if (working === pass) working = null;
    });
    working = pass;
    return pass;
  };
  const timer = setInterval(() => {
    if (!closed && !deps.closing())
      void tick().catch((error: Error) => store.log(null, 'error', error.message));
  }, 250);
  timer.unref();
  requests.advance = tick;
  requests.close = async () => {
    closed = true;
    clearInterval(timer);
    await working;
  };
}
