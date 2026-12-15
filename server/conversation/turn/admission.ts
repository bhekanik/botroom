import { WORKSPACE_OWNER } from '../../access/index.ts';
import { decideAdmissionSlot } from './request-admission.machine.ts';
import type { AcceptedSubmission, ParentRun } from './pi-turn.ts';
import type {
  AdmissionDeps,
  GroupDelivery,
  ScheduledTask,
  SubmissionStart,
  SubmitOptions,
} from './admission-types.ts';
import { createSteeringAdmission } from './admission-steering.ts';
import { createPerformSubmission } from './admission-submit.ts';

export function createAdmission<Scheduled extends ScheduledTask, Delivery extends GroupDelivery>(
  deps: AdmissionDeps<Scheduled, Delivery>,
) {
  const {
    store,
    deletingBots,
    clearingRoots,
    isClearing,
    submissionStarts,
    stopEpochs,
    contextScope,
  } = deps;
  const steering = createSteeringAdmission(deps);
  const performSubmit = createPerformSubmission(deps, steering);
  async function submit(
    id: string,
    content: string,
    requestId: string,
    parentRun: ParentRun | null = null,
    {
      source = 'internal',
      words,
      tokenName = null,
      attachmentIds = [],
      account = WORKSPACE_OWNER,
      model = null,
      retryOf = null,
      retryFrom = deps.RETRY_FAILED,
      edited = false,
      handoffResend = false,
      onAdmitted = null,
      labelsOf = null,
      reply = null,
      endedSlice = null,
      workExecution,
    }: SubmitOptions = {},
  ): Promise<AcceptedSubmission> {
    deps.itemExecutions?.assert(workExecution);
    if (
      source === 'owner'
        ? !['person', 'token'].includes(words as string)
        : words !== undefined && words !== 'person'
    )
      throw new Error('An input says whose words it is: person or token.');
    if (words === 'token' && !tokenName) throw new Error('A token message names its token.');
    if (words === undefined) words = 'person';
    if (deletingBots.size && deletingBots.has(store.chat(id).botId))
      throw new Error('This bot is being deleted.');
    if (clearingRoots.size && isClearing(id))
      throw new Error('This conversation is being cleared.');
    const starting = submissionStarts.get(id);
    if (
      starting?.requestId === requestId &&
      (starting.workExecution?.workItemId !== workExecution?.workItemId ||
        starting.workExecution?.generation !== workExecution?.generation)
    )
      throw new Error('The work execution changed while admission was pending.');
    const slot = decideAdmissionSlot(starting ?? null, {
      requestId,
      content,
      source,
      words,
      account,
      model,
      retryOf,
      retryFrom,
      edited,
      handoffResend,
      reply,
      attachmentIds,
      hasParentRun: !!parentRun,
    });
    if (slot === 'refuse') throw new Error('This chat is already accepting a request.');
    if (slot === 'join') return starting!.promise!;
    if (slot === 'wait') {
      const epoch = stopEpochs.get(id) ?? 0,
        scope = contextScope(id);
      await starting!.promise;
      if ((stopEpochs.get(id) ?? 0) !== epoch || contextScope(id) !== scope)
        throw new Error('Submission cancelled or conversation access changed.');
      return submit(id, content, requestId, parentRun, {
        source,
        words,
        tokenName,
        attachmentIds,
        account,
        onAdmitted,
        reply,
        endedSlice,
        workExecution,
      });
    }
    const start: SubmissionStart = {
      requestId,
      content,
      source,
      words,
      account,
      model,
      retryOf,
      retryFrom,
      edited,
      handoffResend,
      reply: structuredClone(reply),
      attachmentIds: structuredClone(attachmentIds),
      promise: null,
      workExecution,
    };
    submissionStarts.set(id, start);
    start.promise = performSubmit(
      id,
      content,
      requestId,
      parentRun,
      source,
      start.attachmentIds,
      account,
      {
        words,
        tokenName,
        model,
        retryOf,
        retryFrom,
        edited,
        handoffResend,
        onAdmitted,
        labelsOf,
        reply,
        endedSlice,
        workExecution,
      },
    ).finally(() => {
      if (submissionStarts.get(id) === start) submissionStarts.delete(id);
    });
    return start.promise;
  }
  return { submit, performSubmit, ...steering };
}
