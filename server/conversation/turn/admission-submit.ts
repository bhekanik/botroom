import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { required, WORKSPACE_OWNER } from '../../access/index.ts';
import { decideAdmission } from './request-admission.machine.ts';
import { dreamIntent } from './dream-intent.ts';
import { MessageQuote } from '../../../contracts/index.ts';
import { targetMessage } from '../record/message-targets.ts';
import { notifyAdmission } from './native-admission.ts';
import { assertDelegationAdmission } from './admission-delegation.ts';
import { OPENROUTER } from '../../models/index.ts';
import { isCustomProvider } from '../../vault/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { InputReceiptRow } from '../attachment-rows.ts';
import type { AcceptedSubmission, ParentRun } from './pi-turn.ts';
import type {
  AdmissionEffect,
  AdmissionEvent,
  AdmissionPhase,
} from './request-admission.machine.ts';
import type {
  AdmissionDeps,
  GroupDelivery,
  PerformOptions,
  ScheduledTask,
  SelectedModel,
} from './admission-types.ts';
import type { createSteeringAdmission } from './admission-steering.ts';
import {
  assertTodoContinuation,
  createInputContinuationGuard,
} from './admission-input-continuation.ts';
import { createAdmittedDelivery } from './admission-delivery.ts';
import { capturePrivateAdmission } from './admission-private.ts';

export function createPerformSubmission<
  Scheduled extends ScheduledTask,
  Delivery extends GroupDelivery,
>(
  deps: AdmissionDeps<Scheduled, Delivery>,
  {
    replaySteering,
    steerRun,
    steersChild,
  }: ReturnType<typeof createSteeringAdmission<Scheduled, Delivery>>,
) {
  const {
    store,
    stopEpochs,
    followThroughScopes,
    privateOwner,
    privacy,
    publicResearch,
    scheduleRuns,
    vault,
    SECRET_IN_MESSAGE,
    groups,
    transcript,
    conversation,
    scheduleEligible,
    policy,
    attachments,
    isBusy,
    beforeAdmission,
    delegatedModels,
    preferences,
    requesters,
    openrouter,
    modelFallback,
    customProviders,
    validateModel,
    fallback,
    sameModelReady,
    guardedModels,
    activeRuns,
    helpers,
    messageReplies,
    piStorage,
  } = deps;
  const deliverAdmitted = createAdmittedDelivery(deps);
  async function performSubmit(
    id: string,
    content: string,
    requestId: string,
    parentRun: ParentRun | null,
    source: string,
    attachmentIds: string[],
    account: string = WORKSPACE_OWNER,
    {
      words = 'person',
      tokenName = null,
      model: chosenModel = null,
      retryOf = null,
      retryFrom = deps.RETRY_FAILED,
      edited = false,
      handoffResend = false,
      onAdmitted = null,
      labelsOf = null,
      reply = null,
      endedSlice = null,
      workExecution,
    }: PerformOptions = {},
  ): Promise<AcceptedSubmission> {
    const epoch = stopEpochs.get(id) || 0;
    let phase = 'accepting' as AdmissionPhase;
    const advance = (event: AdmissionEvent): AdmissionEffect[] | null => {
      const decided = decideAdmission(phase, event);
      if (decided.disposition !== 'applied') return null;
      phase = decided.phase;
      return decided.effects;
    };
    const stopFence = (): AdmissionEffect[] | null => {
      if (phase === 'accepting' || phase === 'committing')
        deps.itemExecutions?.assert(workExecution);
      const current = stopEpochs.get(id) || 0;
      const effects = advance({ type: 'stopCheck', captured: epoch, current });
      return effects === null
        ? current === epoch
          ? null
          : []
        : phase === 'aborted'
          ? effects
          : null;
    };
    const stoppedError = () => new Error('Submission cancelled by Stop.');
    store.chat(id);
    const privateAdmission = capturePrivateAdmission(
      deps,
      id,
      source,
      account,
      parentRun,
      requestId,
      epoch,
    );
    const followThrough = source === 'internal' && followThroughScopes.get(requestId);
    const assertFollowThrough = privateAdmission.assertCurrent;
    assertFollowThrough();
    const research = publicResearch.get(id);
    if (research) {
      publicResearch.assertCurrent(id);
      if (
        source !== 'helper' ||
        content !== research.brief ||
        account !== research.account ||
        attachmentIds.length ||
        parentRun ||
        chosenModel ||
        retryOf ||
        labelsOf ||
        store.latestRun(id)
      )
        throw new Error('A public research context accepts only its approved brief once.');
    }
    const scheduleBinding = scheduleRuns.forTask(id);
    if (source === 'owner' && scheduleBinding)
      throw new Error(
        'Scheduled work runs in a hidden task thread. Send your message in its conversation.',
      );
    required(content, 'Message', 32000);
    required(requestId, 'Request ID', 200);
    const assertTask = () =>
      deps.delegatedRuns?.admission(id, requestId, parentRun?.rootRunId) ?? null;
    const delegatedTask = assertTask();
    if (delegatedTask && (source !== 'internal' || account !== delegatedTask.requester))
      throw new Error('The teammate task input changed its source or requester.');
    if (delegatedTask && deps.delegatedRuns)
      content = deps.delegatedRuns.prepareInput(id, requestId, parentRun?.rootRunId, content);
    if (!Array.isArray(attachmentIds) || (source !== 'owner' && attachmentIds.length))
      throw new Error('Only owner composer inputs can attach files.');
    if (source === 'owner' && vault.leaks(account, content)) throw new Error(SECRET_IN_MESSAGE);
    if (!reply && !attachmentIds.length && dreamIntent(content, source)) {
      if (parentRun || store.chat(id).parentId)
        throw new Error('Dream invocation requires a direct owner conversation.');
      const job = deps.dream.start({ chatId: id, requestId: `owner:${requestId}` }, undefined, {
        onAdmitted,
      });
      return {
        id: job.id,
        dream: true,
        wait: () => deps.dream.wait(job.id) as Promise<{ status: string }>,
      };
    }
    if (reply !== null) {
      if (source !== 'owner') throw new Error('Only a person’s message can quote another message.');
      reply = MessageQuote.parse(reply);
      if (!groups.groupOfChat(id)) {
        const current = targetMessage((await transcript(id)).entries ?? [], reply.target);
        if (
          !current ||
          current.role !== reply.role ||
          current.text.slice(0, 32_000) !== reply.text ||
          !privacy.canSeeChat(account, id)
        )
          throw new Error('The message you are replying to is no longer available.');
      }
    }
    const groupInput =
      !parentRun && source === 'owner' && words === 'person' && groups.groupOfChat(id);
    if (reply && groups.groupOfChat(id) && !groupInput)
      throw new Error('Only a group member’s own message can quote a group message.');
    const assertGroupInput = () => {
      const bound = deps.groupRunner!.inputForDelivery(id, requestId, account, {
        retryOf,
        edited,
        content,
      });
      if (
        !bound ||
        JSON.stringify(bound.quote === null ? null : MessageQuote.parse(bound.quote)) !==
          JSON.stringify(reply)
      )
        throw new Error('The group message you are replying to is no longer available.');
      return bound;
    };
    if (groupInput) assertGroupInput();
    const c = await conversation(id);
    if (stopFence()) throw stoppedError();
    if (scheduleRuns.forTask(id) && !scheduleEligible(scheduleRuns.forTask(id)))
      throw new Error('This scheduled occurrence stopped or lost its authority.');
    if (source === 'reminder' || requestId.startsWith('schedule-')) {
      const chat = store.chat(id);
      const permission = policy.decide({ action: 'schedule' }, [...chat.lineage, chat.botId]);
      if (permission.decision !== 'allow')
        throw new Error(`Scheduled delivery blocked by current policy: ${permission.reason}`);
    }
    const retry = store.db
      .prepare('SELECT 1 FROM runs WHERE chatId=? AND requestId=?')
      .get(id, requestId);
    const accepted = attachments.acceptedInput(id, requestId);
    if (accepted?.kind === 'botroom.steer')
      return replaySteering(
        id,
        content,
        accepted,
        account,
        source,
        parentRun,
        attachmentIds,
        chosenModel,
        retryOf,
      );
    if (!retry) {
      const activeRun = store.run(id);
      const interruptsGreeting =
        source === 'owner' && activeRun?.requestId.startsWith('bot-greeting-');
      if (interruptsGreeting && activeRun) {
        store.finishRun(activeRun.id, 'interrupted');
        if (activeRuns.get(id) === activeRun.id) activeRuns.delete(id);
        await c.abort(ctx);
      } else if (steersChild(id, source, requestId) || (await isBusy(id)))
        return steerRun(id, content, requestId, c, {
          account,
          source,
          words,
          parentRun,
          attachmentIds,
          chosenModel,
          retryOf,
          epoch,
          onAdmitted,
          reply,
          labelsOf,
        });
      const orphan = store.run(id);
      if (orphan) store.finishRun(orphan.id, 'interrupted');
    }
    await beforeAdmission?.({ chatId: id, requestId, source });
    const assertInputContinuation = createInputContinuationGuard(deps, {
      id,
      source,
      requestId,
      parentRun,
    });
    const inputContinuation = assertInputContinuation();
    assertTodoContinuation(deps, id, source, requestId);
    if (stopFence()) throw stoppedError();
    if (scheduleRuns.forTask(id) && !scheduleEligible(scheduleRuns.forTask(id)))
      throw new Error('This scheduled occurrence stopped or lost its authority.');
    if (source === 'reminder' || requestId.startsWith('schedule-')) {
      const chat = store.chat(id);
      const permission = policy.decide({ action: 'schedule' }, [...chat.lineage, chat.botId]);
      if (permission.decision !== 'allow')
        throw new Error(`Scheduled delivery blocked by current policy: ${permission.reason}`);
    }
    if (source === 'internal' && requestId.startsWith('native-result-'))
      deps.continuations.assertNativeDelivery(
        requestId.slice('native-result-'.length),
        id,
        parentRun,
      );
    if (source === 'internal' && requestId.startsWith('action-result-blocked-'))
      deps.blockedRequests.assertDelivery(
        requestId.slice('action-result-blocked-'.length),
        id,
        parentRun,
      );
    if (requestId.startsWith('delegate-') && !delegatedTask)
      assertDelegationAdmission(deps, id, parentRun);
    const previousInput = store.db
      .prepare('SELECT * FROM input_receipts WHERE chatId=? AND requestId=?')
      .get(id, requestId) as InputReceiptRow | undefined;
    const selected: SelectedModel = previousInput
      ? { provider: previousInput.provider, model: previousInput.model }
      : (chosenModel ??
        delegatedModels.forRun(id, parentRun?.rootRunId) ??
        (scheduleBinding ? (JSON.parse(scheduleBinding.model) as SelectedModel | null) : null) ??
        preferences.chatModel(id).effective);
    const requester = parentRun ? requesters.root(parentRun.rootRunId) : account;
    try {
      if (selected.provider === OPENROUTER)
        await openrouter.assertRunnable(requester, selected.model);
      else if (isCustomProvider(selected.provider))
        customProviders.assertRunnable(requester, selected.provider, selected.model);
      else validateModel(selected.provider, selected.model, requester);
    } catch (error) {
      const subscription = selected.provider !== OPENROUTER && !isCustomProvider(selected.provider);
      const listReady = () =>
        subscription &&
        modelFallback.chain(requester).some((ref) => !fallback.resolve(requester, ref, null).skip);
      if (
        isCustomProvider(selected.provider) ||
        !((await sameModelReady(requester, selected)) || listReady())
      )
        throw error;
    }
    attachments.validate(
      id,
      attachmentIds,
      isCustomProvider(selected.provider)
        ? customProviders.piModel(selected.provider, selected.model, requester)
        : guardedModels.getModel(selected.provider, selected.model),
    );
    let run: RunRow, receipt: InputReceiptRow;
    const unsubmittedTask =
      !!delegatedTask && !!retry && !(await piStorage.submissionByRequest(id, requestId, ctx));
    const undo = async (effects: readonly AdmissionEffect[]) => {
      for (const effect of effects) {
        if (effect === 'cancelRun' || effect === 'failRun') {
          store.finishRun(run.id, effect === 'cancelRun' ? 'cancelled' : 'failed');
          deps.followThroughs.settleObserved(run.id);
        } else if (effect === 'dropActive') {
          if (activeRuns.get(id) === run.id) activeRuns.delete(id);
        } else if (effect === 'abortConversation') await c.abort(ctx);
        else throw new Error(`Unsupported admission effect: ${effect as string}.`);
      }
    };
    const firstTurn =
      !retry && !retryOf && !parentRun && source === 'owner' && !store.latestRun(id);
    store.db.exec('BEGIN IMMEDIATE');
    advance({ type: 'commitStarted' });
    try {
      assertFollowThrough();
      const taskAttempt = assertTask();
      if (
        followThrough &&
        !retry &&
        deps.latestOfRequest(id, followThrough.rootRunId)?.id !== followThrough.afterRunId
      ) {
        throw new Error('A newer turn of this request already started.');
      }
      if (retryOf && !retry) {
        const latest = store.latestRun(id);
        if (latest?.id !== retryOf || !retryFrom.includes(latest.status))
          throw new Error(deps.RETRY_STALE);
      }
      if (handoffResend && !retry)
        deps.assertHandoffResend(id, requestId, { account, source, parentRun, retryOf });
      const groupDelivery = groupInput ? assertGroupInput() : null;
      if (inputContinuation) assertInputContinuation();
      run = store.beginRun(
        id,
        requestId,
        taskAttempt && parentRun
          ? { rootRunId: parentRun.rootRunId, deadline: taskAttempt.deadline }
          : parentRun,
      );
      deps.itemExecutions?.bind(run.id, workExecution);
      if (unsubmittedTask && taskAttempt) run = store.readmitUnsubmitted(run, taskAttempt.deadline);
      if (groupDelivery) deps.groupRunner!.admitInput(run.id, groupDelivery);
      if (!parentRun) requesters.recordRun(run.rootRunId, account);
      privateAdmission.record(run);
      if (scheduleBinding) {
        const original = store.db
          .prepare('SELECT id,deadline FROM runs WHERE chatId=? AND requestId=?')
          .get(id, scheduleBinding.requestId) as Pick<RunRow, 'id' | 'deadline'> | undefined;
        const blockedRecovery =
          source === 'internal' && requestId.startsWith('action-result-blocked-');
        if (blockedRecovery)
          deps.blockedRequests.assertDelivery(
            requestId.slice('action-result-blocked-'.length),
            id,
            parentRun,
          );
        if (
          requesters.root(run.rootRunId) !== scheduleBinding.account ||
          !original ||
          run.rootRunId !== original.id ||
          (!blockedRecovery && !inputContinuation && run.deadline > original.deadline)
        )
          throw new Error('The scheduled continuation changed its requester, root or budget.');
      }
      if (!parentRun && source === 'owner' && words === 'person')
        policy.given.noteOwner(
          run.rootRunId,
          groupDelivery ? groupDelivery.ownerText : content,
          !reply && !groupDelivery && !store.chat(id).parentId && privateOwner(id) === account
            ? { chatId: id, botId: store.chat(id).botId, account }
            : undefined,
        );
      else if (
        !parentRun &&
        source === 'internal' &&
        (scheduleRuns.get(requestId) || requestId.startsWith('schedule-'))
      ) {
        const scheduled = scheduleRuns.get(requestId);
        const approved = scheduled
          ? (JSON.parse(scheduled.scheduleState) as { prompt?: string }).prompt
          : deps.automation.approvedPrompt(requestId);
        if (approved) policy.given.noteOwner(run.rootRunId, approved);
      }
      const inherited = labelsOf ? store.requestLabels(labelsOf) : null;
      if (
        inherited &&
        (inherited.integrity === 'untrusted' || inherited.confidentiality === 'private')
      )
        store.markLabels(run.rootRunId, inherited);
      if (research) {
        store.db
          .prepare('UPDATE runs SET deadline=? WHERE id=?')
          .run(Math.min(run.deadline, research.deadline), run.id);
        run = store.run(id)!;
        store.markLabels(run.rootRunId, { integrity: 'untrusted', confidentiality: 'public' });
      }
      receipt = attachments.admit(run, content, attachmentIds, selected);
      if (source === 'owner') messageReplies.admit(id, requestId, reply);
      if (reply)
        store.markLabels(run.rootRunId, { integrity: 'untrusted', confidentiality: 'private' });
      if (
        !parentRun &&
        source === 'internal' &&
        requestId.startsWith('webhook-') &&
        deps.initiativeRoot(run.rootRunId)
      ) {
        store.markLabels(run.rootRunId, { integrity: 'untrusted', confidentiality: 'public' });
      }
      const scheduled = scheduleRuns.forTask(id);
      if (scheduled) scheduleRuns.admitted(scheduled.requestId, run.id, endedSlice);
      notifyAdmission(onAdmitted, {
        kind: 'run',
        inputKind: 'botroom.input',
        originalRequestId: run.requestId,
        chatId: id,
        requestId,
        runId: run.id,
        rootRunId: run.rootRunId,
        deadline: run.deadline,
        requester: requesters.root(run.rootRunId),
      });
      if (stopFence()) throw stoppedError();
      store.db.exec('COMMIT');
      advance({ type: 'committed' });
    } catch (error) {
      store.db.exec('ROLLBACK');
      if (phase === 'committing') advance({ type: 'commitFailed' });
      throw error;
    }
    return deliverAdmitted({
      id,
      content,
      requestId,
      parentRun,
      source,
      attachmentIds,
      account,
      words,
      tokenName,
      retryOf,
      edited,
      reply,
      endedSlice,
      workExecution,
      epoch,
      run,
      receipt,
      c,
      retry,
      research,
      delegatedTask,
      firstTurn,
      followThrough: !!followThrough,
      advance,
      stopFence,
      stoppedError,
      undo,
      assertTask,
      assertFollowThrough,
    });
  }
  return performSubmit;
}
