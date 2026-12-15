import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { createRunTracking } from '../../conversation/index.ts';
import { createFollowThroughRunner, createDelegatedTaskRunner } from '../../work/index.ts';
import type { Submit } from '../../conversation/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { Late } from './late.ts';
import type { AdmissionInput } from './admission-options.ts';

type Extra = Pick<ReturnType<typeof createRunTracking>, 'latestOfRequest' | 'startNextSlice'> & {
  submit: Submit;
};

export function wireFollowThrough(before: AdmissionInput, late: Late, extra: Extra) {
  const {
    store,
    requesters,
    privacy,
    piStorage,
    delegatedModels,
    privateOwner,
    contextScope,
    workItems,
    helpers,
    record,
    recording,
    submissionStarts,
    endedSlices,
    followThroughs,
    stopEpochs,
    isBusy,
    stopTree,
    transcript,
    delegatedRuns,
    modelFallback,
  } = before;
  const { latestOfRequest, startNextSlice, submit } = extra;
  const heldReference = (reference: string, source: string) =>
    workItems.executions.reference(reference)
      ? workItems.executions.referenceHeld(reference)
      : workItems.executions.held(source);
  const followThroughBase = createFollowThroughRunner({
    heldReference,
    heldRun: (id) => workItems.executions.held(id),
    store,
    followThroughs,
    helpers,
    stopEpochs,
    submissionStarts,
    endedSlices,
    requesters,
    record,
    recording,
    privacy,
    isBusy,
    submit,
    privateOwner,
    contextScope,
    latestOfRequest,
    startNextSlice,
    get closing() {
      return late.closing;
    },
  });
  const { advanceFollowThroughs } = followThroughBase;
  const delegatedTaskRunner = createDelegatedTaskRunner({
    heldReference,
    heldRun: (id) => workItems.executions.held(id),
    store,
    tasks: delegatedRuns,
    createChat: before.createChat,
    ownerlessChat: before.ownerlessDelegatedChat,
    busy: async (id) => submissionStarts.has(id) || (await isBusy(id)),
    submit,
    transcript,
    stop: stopTree,
    clearModel: (id) => delegatedModels.clear(id),
    outcomeFor: (id) => workItems.outcomeFor(id),
    runFailure: (id) => modelFallback.failure(id),
    waitingFor: (chatId, rootRunId) => late.continuations.waitingFor(chatId, rootRunId),
    invalidated: (row) => {
      if (
        privateOwner(row.parentChatId) !== row.requester ||
        contextScope(row.parentChatId) !== row.scope ||
        (stopEpochs.get(row.parentChatId) ?? 0) !== row.stopEpoch
      )
        return;
      recording(row.parentChatId, () =>
        record.result(row.parentChatId, {
          id: `delegate-stopped-${row.id}`,
          runId: row.parentRunId,
          origin: 'wake',
          text: 'The teammate task stopped because its original permission or budget is no longer valid. It will not resume by itself.',
        }),
      );
    },
    accepted: async (id, requestId) => !!(await piStorage.submissionByRequest(id, requestId, ctx)),
    delivered: (chatId, requestId) => {
      const run = store.db
        .prepare("SELECT * FROM runs WHERE chatId=? AND requestId=? AND status='completed'")
        .get(chatId, requestId) as RunRow | undefined;
      if (run) void late.requestEnd?.ended(chatId, run);
    },
    continueSlice: async (id, run) => {
      const outcome = workItems.outcomeFor(run.id);
      endedSlices.set(
        run.id,
        outcome?.outcome === 'continue' || (outcome?.outcome === 'wait' && outcome.wakeAt)
          ? 'task_continue'
          : 'restart',
      );
      const result = await startNextSlice(id, run, stopEpochs.get(id) ?? 0);
      const task = delegatedRuns.childTask(id, run.rootRunId);
      if (task && ['stalled', 'failed'].includes(result ?? '')) {
        if (late.continuations.waitingFor(id, run.rootRunId))
          delegatedRuns.continued(task.requestId, run.id);
        else
          delegatedRuns.settleTask(task.requestId, {
            status: 'failed',
            reply:
              'The teammate could not continue safely. Its earlier work stays in the task record.',
          });
      }
    },
    get closing() {
      return late.closing;
    },
  });
  const followThroughRunner = {
    ...followThroughBase,
    idle: async () => {
      await Promise.all([followThroughBase.idle(), delegatedTaskRunner.idle()]);
    },
  };
  async function deliverHelperResults() {
    await followThroughBase.deliverHelperResults();
    await delegatedTaskRunner.tick();
  }
  return { advanceFollowThroughs, followThroughRunner, deliverHelperResults };
}
