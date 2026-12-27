import type { AdmissionInput } from './admission-options.ts';
import { createWorkOwnerCorrections } from '../work-owner-corrections.ts';
import { wireFollowThrough } from './admission-follow-through.ts';
import { createScheduledRoot } from './admission-scheduled-root.ts';
import { wireRetry, readSavedInput } from './admission-retry.ts';
import { wirePublicReview } from './admission-public-review.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createToolWrapper } from '../tool-wrapper.ts';
import { hasT3CodeWorker } from '../../tools/index.ts';
import { textOutput as text } from '../tool-wrapper-output.ts';
import { createRecall } from '../../memory/index.ts';
import {
  createInputEvidence,
  createAdmission,
  createRunTracking,
} from '../../conversation/index.ts';
import type { Submit } from '../../conversation/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { ModelRef } from '../../models/index.ts';
import { SECRET_IN_MESSAGE } from './secret-refusal.ts';
import type { Late } from './late.ts';
export function wireAdmission(before: AdmissionInput, late: Late) {
  const {
    delegatedRuns,
    suppliedLocalTools,
    toolsOnDemand,
    beforeAdmission,
    store,
    messageReplies,
    requestDispatches,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    libraryLinks,
    accountOf,
    preferences,
    attachments,
    piStorage,
    skills,
    interactions,
    resultLinks,
    cloud,
    todoOperations,
    scheduleRuns,
    guardedModels,
    vault,
    credentialRequests,
    openrouter,
    customProviders,
    modelFallback,
    fallback,
    routesFor,
    appConnections,
    delegatedModels,
    conversationLife,
    privateOwner,
    contextScope,
    recaps,
    doneWhen,
    workItems,
    helpers,
    publicResearch,
    desks,
    record,
    citations,
    recording,
    childAuthority,
    deletingBots,
    clearingRoots,
    submissionStarts,
    followThroughScopes,
    activeRuns,
    knowledgeQueries,
    timers,
    preparations,
    closingRuns,
    steering,
    endedSlices,
    trackedRuns,
    activeTools,
    runningTools,
    followThroughs,
    stopEpochs,
    live,
    scheduleEligible,
    deliverSchedule,
    isClearing,
    isBusy,
    stopTree,
    validateModel,
    conversation,
    monitor,
    transcript,
    checkResultLinks,
  } = before;
  const { inputEvidence } = createInputEvidence({
    store,
    requesters,
    contextScope,
    attachments,
    piStorage,
  });
  const { knowledgeSources, knowledgeCaptureSources, recallSource } = createRecall({
    store,
    monitor,
    privacy,
    citations,
    knowledge,
    policy,
  });
  const { submit: admit } = createAdmission({
    correctWorkOwner: (...args) => createWorkOwnerCorrections(before).apply(...args),
    itemExecutions: workItems.executions,
    store,
    deletingBots,
    clearingRoots,
    isClearing,
    submissionStarts,
    stopEpochs,
    contextScope,
    followThroughScopes,
    followThroughs,
    privateOwner,
    privacy,
    publicResearch,
    scheduleRuns,
    vault,
    SECRET_IN_MESSAGE,
    groups,
    transcript,
    monitor,
    conversation,
    scheduleEligible,
    policy,
    attachments,
    isBusy,
    beforeAdmission,
    interactions,
    credentialRequests,
    todoOperations,
    delegatedModels,
    delegatedRuns,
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
    doneWhen,
    desks,
    recording,
    record,
    publicToolDefinitions: (...a) => publicToolDefinitions(...a),
    skills,
    cloud,
    knowledgeQueries,
    timers,
    preparations,
    recaps,
    conversationLife,
    closingRuns,
    steering,
    piStorage,
    live,
    latestOfRequest: (...a) => latestOfRequest(...a),
    isTaskRoot: (...a) => isTaskRoot(...a),
    trackRun: (...a) => trackRun(...a),
    armTimer: (...a) => armTimer(...a),
    originOf: (...a) => originOf(...a),
    assertHandoffResend: (...a) => assertHandoffResend(...a),
    ownWords: (...a) => ownWords(...a),
    initiativeRoot: (...a) => initiativeRoot(...a),
    heartbeatRoot: (...a) => heartbeatRoot(...a),
    isHeartbeatTask: (chatId) => Boolean(late.heartbeats?.isHeartbeatTask(chatId)),
    heartbeatTaskTrigger: (chatId) => late.heartbeats?.heartbeatTaskTrigger(chatId) ?? null,
    standingTools: (chatId) => late.arrivals?.grants.toolsFor(chatId) ?? [],
    get RETRY_FAILED() {
      return RETRY_FAILED;
    },
    get RETRY_STALE() {
      return RETRY_STALE;
    },
    get toolDefinitions() {
      return toolDefinitions;
    },
    hiddenTools: (account) => appConnections.hiddenTools(account),
    get dream() {
      return late.dream;
    },
    get groupRunner() {
      return late.groupRunner;
    },
    get automation() {
      return late.automation;
    },
    get continuations() {
      return late.continuations;
    },
    get blockedRequests() {
      return late.blockedRequests;
    },
    get reminderRequests() {
      return late.reminderRequests;
    },
    get acknowledgements() {
      return late.acknowledgements;
    },
    statusNarrator: late.statusNarrator,
    get harness() {
      return late.harness;
    },
  });
  const submit: Submit = (id, content, requestId, parent, options = {}) =>
    admit(id, content, requestId, parent, {
      ...options,
      workExecution:
        options.workExecution ??
        workItems.executions.request(requestId, options.endedSlice ?? options.workParentRunId),
    });
  late.submit = submit;
  const savedInput = readSavedInput.bind(null, piStorage);
  const scheduledRoot = createScheduledRoot({
    store,
    scheduleRuns,
    originOf: (runId) => originOf(runId),
    late,
  });
  const {
    recordFailure,
    libraryPending,
    trackRun,
    recoverCompleted,
    quietCards,
    isTaskRoot,
    continuesAtSliceEnd,
    isPersonRequestRun,
    latestOfRequest,
    startNextSlice,
    armTimer,
  } = createRunTracking({
    store,
    steering,
    closingRuns,
    endedSlices,
    followThroughScopes,
    timers,
    trackedRuns,
    activeRuns,
    submissionStarts,
    stopEpochs,
    monitor,
    modelFallback,
    requesters,
    privacy,
    libraryLinks,
    resultLinks,
    record,
    recording,
    privateOwner,
    contextScope,
    requestDispatches,
    workItems,
    doneWhen,
    ownWords: (runId) => ownWords(runId),
    followThroughs,
    helpers,
    delegatedRuns,
    deliverHelperResults: (...a) => deliverHelperResults(...a),
    advanceFollowThroughs: (...a) => advanceFollowThroughs(...a),
    checkResultLinks,
    publicResearch,
    transcript,
    deliverSchedule,
    originOf: (runId) => originOf(runId),
    scheduleRuns,
    scheduleEligible,
    submit: (...a): ReturnType<Submit> => submit(...a),
    isBusy,
    policy,
    execution,
    interactions,
    conversation,
    stopTree,
    get closing() {
      return late.closing;
    },
    get continuations() {
      return late.continuations;
    },
    get contextFlush() {
      return late.contextFlush;
    },
    get requestEnd() {
      return late.requestEnd;
    },
    get doctor() {
      return late.doctor;
    },
    get conversationRequests() {
      return late.conversationRequests;
    },
  });
  late.libraryPending = libraryPending;
  late.isTaskRoot = isTaskRoot;
  late.isPersonRequestRun = isPersonRequestRun;
  const { advanceFollowThroughs, followThroughRunner, deliverHelperResults } = wireFollowThrough(
    before,
    late,
    { latestOfRequest, startNextSlice, submit },
  );
  const RETRY_FAILED = ['failed'];
  const RETRY_STALE = 'Only the latest reply can be retried.';
  async function sameModelReady(account: string, selected: ModelRef) {
    const routes = await routesFor(account, selected).catch(() => []);
    return routes.some((ref) => !fallback.resolve(account, ref, null).skip);
  }
  function appGuide(account?: string | null) {
    const hidden = ['starling_read'];
    if (!hasT3CodeWorker(execution.workers())) hidden.push('t3_thread');
    hidden.push('heartbeat_outcome', ...appConnections.hiddenTools(account));
    if (!late.heartbeats?.hasAnyRows()) hidden.push('set_heartbeat');
    if (!account || !before.whatsapp.isConnected(account)) hidden.push('whatsapp_send');
    return {
      tools: registeredTools.filter((name) => !hidden.includes(name)).sort(),
      settings: store.settings(),
      controls:
        'Owner Skills controls change optional guidance only. Dream now uses the existing bounded private engine; nightly needs separate exact owner confirmation.',
      limitations: {
        cloud: cloud.manager.enabled
          ? 'Enabled; budget and bot grants required'
          : 'Disabled; no in-app enablement',
        browserOnWorkers: 'Unavailable',
        protectedLogin: cloud.manager.enabled
          ? 'Available through browse secret_fill on a protected computer, within existing vault scope'
          : 'Requires an enabled bot computer',
        push: 'Unavailable; replies appear in Botroom',
        skillAuthority:
          'No installs, hooks, MCP, permissions or owner consent can come from skill text',
      },
    };
  }
  const originOf = (runId: unknown) =>
    typeof runId === 'string'
      ? (
          store.db.prepare('SELECT source FROM run_origins WHERE runId=?').get(runId) as
            | { source: string }
            | undefined
        )?.source
      : undefined;
  late.originOf = originOf;
  const {
    outsideTools,
    currentModel,
    retryState,
    retryView,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    assertHandoffResend,
    resendHandoff,
    retryTurn,
    retryDoctorTurn,
    ownWords,
    humanTurn,
    interactiveTurn,
    personRequested,
    requestableModel,
  } = wireRetry(before, late, {
    submit,
    originOf,
    savedInput,
    scheduledRoot,
    RETRY_FAILED,
    RETRY_STALE,
  });
  const { resolveReviewModel, checkedPublicResearch } = wirePublicReview(before, late, {
    humanTurn,
    savedInput,
  });
  const {
    tool,
    toolDefinitions,
    registeredTools,
    publicToolDefinitions,
    trustOfRoot,
    initiativeRoot,
    heartbeatRoot,
    askForRefusedHosts,
    trailOf,
  } = createToolWrapper({
    savedInput,
    toolsOnDemand,
    standingTools: (chatId) => late.arrivals?.grants.toolsFor(chatId) ?? [],
    isTrustedWebhookTask: (chatId) => Boolean(late.webhooks?.trustedTask(chatId)),
    isHeartbeatTask: (chatId) => Boolean(late.heartbeats?.isHeartbeatTask(chatId)),
    heartbeatTaskTrigger: (chatId) => late.heartbeats?.heartbeatTaskTrigger(chatId) ?? null,
    itemExecutions: workItems.executions,
    store,
    execution,
    policy,
    privacy,
    preferences,
    vault,
    cloud,
    helpers,
    publicResearch,
    scheduleRuns,
    stopEpochs,
    todoOperations,
    live,
    endedSlices,
    activeTools,
    runningTools,
    statusNarrator: late.statusNarrator,
    accountOf,
    originOf,
    scheduledRoot,
    scheduleEligible,
    childAuthority,
    continuesAtSliceEnd,
    checkedPublicResearch,
    suppliedLocalTools,
    text,
    get reminderRequests() {
      return late.reminderRequests;
    },
    get continuations() {
      return late.continuations;
    },
    get blockedRequests() {
      return late.blockedRequests;
    },
    get helperStarts() {
      return late.helperStarts;
    },
  });
  late.toolDefinitions = toolDefinitions;
  late.initiativeRoot = initiativeRoot;
  late.heartbeatRoot = heartbeatRoot;
  late.trailOf = trailOf;
  execution.trustOfRoot = trustOfRoot;
  execution.initiativeChat = (chatId) => initiativeRoot(store.run(chatId)?.rootRunId);
  return {
    retryDoctorTurn,
    resolveReviewModel,
    inputEvidence,
    recallSource,
    knowledgeCaptureSources,
    knowledgeSources,
    submit,
    savedInput,
    scheduledRoot,
    isTaskRoot,
    recordFailure,
    armTimer,
    trackRun,
    recoverCompleted,
    continuesAtSliceEnd,
    startNextSlice,
    quietCards,
    libraryPending,
    followThroughRunner,
    deliverHelperResults,
    advanceFollowThroughs,
    RETRY_FAILED,
    RETRY_STALE,
    outsideTools,
    appGuide,
    currentModel,
    originOf,
    retryTurn,
    retryState,
    handoffState,
    handoffRefusal,
    handoffToolsRan,
    resendHandoff,
    retryView,
    humanTurn,
    interactiveTurn,
    personRequested,
    requestableModel,
    publicToolDefinitions,
    tool,
    trustOfRoot,
    initiativeRoot,
    heartbeatRoot,
    askForRefusedHosts,
  };
}
export type AdmissionStage = ReturnType<typeof wireAdmission>;
