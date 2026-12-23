import type { ConversationInput } from './conversation-options.ts';
import { wireConversationWork } from './conversation-work.ts';
import { wireConversationRecord } from './conversation-record.ts';
import { wireConversationWakeModels } from './conversation-wake-models.ts';
import { wireConversationDelegation } from './conversation-delegation.ts';
import { wireConversationSchedules } from './conversation-schedules.ts';
import { wireConversationLifecycle } from './conversation-lifecycle.ts';
import { wireWorkControls } from './conversation-work-controls.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import {
  FollowThroughs,
  DescendantWorkHolds,
  deliveredMessage,
  deliverySource,
} from '../../work/index.ts';
import {
  createDeskMessages,
  createRunState,
  StopEpochs,
  CUT_TRIGGER_PREFIX,
  findSummaryEntry,
  createTranscripts,
  createResultLinkCheck,
  createChatTreeRemoval,
  deleteChatRows,
} from '../../conversation/index.ts';
import { OPENROUTER } from '../../models/index.ts';
import { EventBus, LiveUpdates } from '../../notifications/index.ts';
import { openConversationView } from '../conversation-view.ts';
import type { Late } from './late.ts';

export function wireConversation(before: ConversationInput, late: Late) {
  const {
    store,
    vault,
    accountOf,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    aboutYou,
    attachments,
    piStorage,
    resultLinks,
    cloud,
    subscriptions,
    models,
    providerKeys,
    customProviders,
    modelFallback,
    privateOwner,
    contextScope,
  } = before;
  const {
    recaps,
    recapSweep,
    conversationGoals,
    workScope,
    capturedChat,
    doneWhen,
    mandates,
    workItems,
    watches,
    helpers,
    publicResearch,
  } = wireConversationWork(before, late, {
    conversation,
    isClearing: (...args) => isClearing(...args),
    get stopEpochs() {
      return stopEpochs;
    },
    get record() {
      return record;
    },
    recording: (...args) => recording(...args),
    scheduleEligible: (...args) => scheduleEligible(...args),
  });
  const {
    compactions,
    contextFacts,
    contextOf,
    webRead,
    constraints,
    journal,
    episodes,
    desks,
    record,
    citations,
    search,
    recording,
  } = wireConversationRecord(before, late, {
    workScope,
    capturedChat,
    get stopEpochs() {
      return stopEpochs;
    },
    startChat: (...args) => startChat(...args),
    removeChatTree: (...args) => removeChatTree(...args),
  });
  const {
    startHelperChat,
    childAuthority,
    attenuateFor,
    assistantText,
    goalRuns,
    wake,
    modelSettings,
    backgroundModels,
    builtInDefault,
    defaultModel,
    registry,
    inspectHarness,
  } = wireConversationWakeModels(before, late, {
    workItems,
    helpers,
    publicResearch,
    desks,
    record,
    recording,
    mandates,
    watches,
    monitor,
    startChat: (...args) => startChat(...args),
    startTaskChat: (...args) => startTaskChat(...args),
  });
  late.record = record;
  late.desks = desks;
  late.deskMessage = createDeskMessages({
    conversation,
    isClearing: (chatId) => isClearing(chatId),
    record,
    now: Date.now,
    assistantMessage: (chatId, text, at) =>
      deliveredMessage(
        deliverySource(
          [],
          (provider, model) => before.guardedModels.getModel(provider, model),
          before.preferences.chatModel(chatId).effective,
        ),
        text,
        at,
      ),
  });
  late.closing = false;
  const runState = createRunState();
  const {
    views,
    timers,
    submissionStarts,
    steering,
    closingRuns,
    endedSlices,
    followThroughScopes,
    activeTools,
    runningTools,
    activeRuns,
    preparations,
    requestBriefs,
    failedBriefs,
    knowledgeQueries,
    deletingBots,
    clearingRoots,
    trackedRuns,
  } = runState;
  const stopEpochs = new StopEpochs(store.db);
  const followThroughs = new FollowThroughs(
    store.db,
    (admission) =>
      requesters.root(admission.rootRunId) === admission.account &&
      privateOwner(admission.chatId) === admission.account &&
      contextScope(admission.chatId) === admission.scope &&
      (stopEpochs.get(admission.chatId) ?? 0) === admission.stopEpoch &&
      privacy.canSendIn(admission.account, admission.chatId),
  );
  helpers.itemExecutions = workItems.executions;
  before.delegatedRuns.itemExecutions = workItems.executions;
  const descendantHolds = new DescendantWorkHolds(store.db, workItems.executions);
  followThroughs.afterWrite = (source) => descendantHolds.retain(source);
  wireConversationDelegation(before, late, { stopEpochs, mandates });
  const events = new EventBus();
  late.tell = (type, data, audience) => events.publish(type, data, { audience });
  const live = new LiveUpdates(events, () => ({
    store,
    execution,
    cloud,
    attention: late.attention,
    choices: (account) => subscriptions.choicesOf(account),
    paidReady: () => providerKeys.any(OPENROUTER),
    customReady: (account, provider, id) => customProviders.knows(account, provider, id),
    tools: activeTools,
    runningTools,
    statusNarrator: late.statusNarrator ?? null,
    redactForChat: (chatId) => {
      try {
        const chat = store.chat(chatId);
        return vault.redactor(accountOf(chat));
      } catch {
        return undefined;
      }
    },
    privacy,
    failures: (runId) => modelFallback.failure(runId),
  }));
  late.live = live;
  const {
    scheduleEligible,
    submitSchedule,
    deliverSchedule,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
    acknowledgementModel,
  } = wireConversationSchedules(before, late, {
    preparations,
    requestBriefs,
    failedBriefs,
    constraints,
    workItems,
    stopEpochs,
    record,
    conversation,
    monitor,
    assistantText,
    backgroundModels,
    recaps,
    live,
    events,
    startTaskChat: (...args) => startTaskChat(...args),
  });
  const {
    isClearing,
    isBusy,
    stopTree,
    stopWorkSuperseded,
    stopRequestsOf,
    visibleIn,
    pauseSchedulesOf,
    validateModel,
    deleteBot,
    exportBot,
    createBot,
    setBotModel,
    starterBotSeeded,
    clearConversation,
    createChat,
    startChat,
    startTaskChat,
    ownerlessDelegatedChat,
  } = wireConversationLifecycle(before, late, {
    clearingRoots,
    preparations,
    activeRuns,
    timers,
    deletingBots,
    views,
    knowledgeQueries,
    trackedRuns,
    submissionStarts,
    conversationGoals,
    helpers,
    publicResearch,
    stopEpochs,
    scheduleAuthorityChanged,
    inspectHarness,
    conversation,
    monitor,
    defaultModel,
    modelSettings,
    desks,
    live,
    recaps,
    episodes,
    events,
    get histories() {
      return histories;
    },
  });

  async function compactNow(chatId: string, trigger: string | null = null) {
    if (isClearing(chatId)) throw new Error('This conversation is being cleared.');
    const conversation = await late.harness.conversation(chatId, ctx);
    if (!conversation) throw new Error('Conversation not found.');
    const task = await conversation.compact(
      trigger ? `${CUT_TRIGGER_PREFIX}${trigger}` : undefined,
      ctx,
    );
    await late.harness.waitForTask(task, ctx);
    await settleCompactions(chatId);
    return compactions.recent(chatId, 1)[0] ?? null;
  }

  async function settleCompactions(chatId: string) {
    const entries = (await monitor(chatId)).entries ?? [];
    compactions.observe(chatId, entries);
    const pi = await conversation(chatId);
    for (const record of compactions.stranded([chatId, pi.id], entries)) {
      const entry = await findSummaryEntry(
        (query, limit, cursor) => pi.entries(query, limit, cursor, ctx),
        record.keptEntryId,
      );
      compactions.settle(chatId, record.id, entry, record.updated);
    }
  }

  async function conversation(id: string) {
    const c = await late.harness.conversation(id, ctx);
    if (!c) throw new Error('Conversation not found.');
    return c;
  }
  async function monitor(id: string) {
    if (!views.has(id)) {
      const view = await openConversationView(late.harness, id);
      views.set(id, view);
      live.watch(id, view);
    }
    return views.get(id)!.value;
  }

  const { histories, transcript, rawEntries } = createTranscripts({ store, monitor, conversation });
  const { checkResultLinks } = createResultLinkCheck({
    store,
    monitor,
    requesters,
    rawEntries,
    privateOwner,
    aboutYou,
    policy,
    knowledge,
    resultLinks,
    live,
    isPersonRequestRun: (runId) => late.isPersonRequestRun(runId),
    originOf: (runId) => late.originOf(runId),
    get closing() {
      return late.closing;
    },
    get reminderRequests() {
      return late.reminderRequests;
    },
  });
  const { removeChatTree } = createChatTreeRemoval({
    store,
    piStorage,
    privacy,
    knowledge,
    views,
    histories,
    stopEpochs,
    activeRuns,
    knowledgeQueries,
    deleteRows: (rootId) => deleteChatRows(store, rootId),
    attachments,
  });
  const workControls = wireWorkControls(before, late, {
    workItems,
    descendantHolds,
    mandates,
    stopEpochs,
    trackedRuns,
    conversation,
    monitor,
  });
  const runWake = wake.runWake;
  wake.runWake = async (item) => (await workControls.runDue(item)) ?? runWake(item);
  const appendVoiceTranscript = async (
    chatId: string,
    role: 'user' | 'assistant',
    text: string,
    engine: string,
  ): Promise<void> => {
    const clean = text.trim();
    if (!clean) return;
    const chat = store.chat(chatId);
    if (!chat) return;
    const now = Date.now();
    const conv = await conversation(chatId);
    const model =
      role === 'user'
        ? [{ role: 'user' as const, content: clean, timestamp: now }]
        : [
            {
              role: 'assistant' as const,
              content: [{ type: 'text' as const, text: clean }],
              api: 'openai-responses' as const,
              provider: 'botroom-voice',
              model: engine,
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: 'stop' as const,
              timestamp: now,
            },
          ];
    await conv.submit(
      {
        type: 'write',
        entry: {
          kind: 'botroom.voice_turn',
          data: { role, engine, at: now },
          model,
        },
      },
      ctx,
    );
    await monitor(chatId);
  };
  return {
    workControls,
    appendVoiceTranscript,
    rawEntries,
    ownerlessDelegatedChat,
    recaps,
    recapSweep,
    conversationGoals,
    workScope,
    doneWhen,
    workItems,
    mandates,
    goalRuns,
    watches,
    helpers,
    publicResearch,
    compactions,
    contextFacts,
    contextOf,
    webRead,
    constraints,
    desks,
    record,
    citations,
    search,
    recording,
    childAuthority,
    attenuateFor,
    startHelperChat,
    wake,
    modelSettings,
    backgroundModels,
    builtInDefault,
    defaultModel,
    registry,
    inspectHarness,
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
    requestBriefs,
    failedBriefs,
    views,
    followThroughs,
    stopEpochs,
    events,
    live,
    scheduleEligible,
    deliverSchedule,
    submitSchedule,
    scheduleAuthorityChanged,
    withdrawScheduleWrites,
    acknowledgementModel,
    isClearing,
    isBusy,
    stopTree,
    stopWorkSuperseded,
    visibleIn,
    pauseSchedulesOf,
    stopRequestsOf,
    validateModel,
    createBot,
    deleteBot,
    exportBot,
    setBotModel,
    starterBotSeeded,
    clearConversation,
    createChat,
    compactNow,
    settleCompactions,
    conversation,
    monitor,
    transcript,
    checkResultLinks,
    removeChatTree,
  };
}

export type ConversationStage = ReturnType<typeof wireConversation>;
