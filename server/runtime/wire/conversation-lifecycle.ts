import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import type { ConversationId } from '@earendil-works/pi-durable';
import { CLEARED_ENTRY } from '../../store/index.ts';
import type { PiConversation } from '../pi-boundary.ts';
import type { PiViewState } from '../../conversation/index.ts';
import type { wireConversationWakeModels } from './conversation-wake-models.ts';
import type { Recaps, createEpisodes } from '../../memory/index.ts';
import type { ConversationGoals, Helpers, createScheduleRunner } from '../../work/index.ts';
import type { PublicResearch } from '../../tools/index.ts';
import {
  createStop,
  createConversationClear,
  createChats,
  withdrawWrites,
} from '../../conversation/index.ts';
import type { createRunState, StopEpochs, createTranscripts } from '../../conversation/index.ts';
import { createBotAdmin } from '../../bots/index.ts';
import type { createDesks } from '../../bots/index.ts';
import type { ModelSettings } from '../../models/index.ts';
import { ApplicationReceipts } from '../../application/index.ts';
import type { EventBus, LiveUpdates } from '../../notifications/index.ts';
import type { Late } from './late.ts';
import type { ConversationInput } from './conversation-options.ts';

type Extra = Pick<
  ReturnType<typeof createRunState>,
  | 'clearingRoots'
  | 'preparations'
  | 'activeRuns'
  | 'timers'
  | 'deletingBots'
  | 'views'
  | 'knowledgeQueries'
  | 'trackedRuns'
  | 'submissionStarts'
> & {
  conversationGoals: ConversationGoals;
  helpers: Helpers;
  publicResearch: PublicResearch;
  stopEpochs: StopEpochs;
  scheduleAuthorityChanged: ReturnType<typeof createScheduleRunner>['scheduleAuthorityChanged'];
  inspectHarness: ReturnType<typeof wireConversationWakeModels>['inspectHarness'];
  conversation(id: string): Promise<PiConversation>;
  monitor(id: string): Promise<PiViewState['value']>;
  defaultModel: ReturnType<typeof wireConversationWakeModels>['defaultModel'];
  modelSettings: ModelSettings;
  desks: ReturnType<typeof createDesks>;
  live: LiveUpdates;
  recaps: Recaps;
  episodes: ReturnType<typeof createEpisodes>;
  events: EventBus;
  readonly histories: ReturnType<typeof createTranscripts>['histories'];
};

export function wireConversationLifecycle(before: ConversationInput, late: Late, extra: Extra) {
  const {
    clearSettleMs,
    store,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    pages,
    preferences,
    attachments,
    piStorage,
    skillProposals,
    interactions,
    cloud,
    accessReviews,
    todoOperations,
    t3Code,
    scheduleRuns,
    subscriptions,
    models,
    credentialRequests,
    openrouter,
    customProviders,
    delegatedRuns,
  } = before;
  const {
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
  } = extra;
  const isClearing = (chatId: string) => {
    try {
      return clearingRoots.has(store.chat(chatId).rootId);
    } catch {
      return false;
    }
  };

  const stopping = createStop({
    store,
    privacy,
    policy,
    execution,
    cloud,
    preferences,
    accessReviews,
    requesters,
    conversationGoals,
    preparations,
    activeRuns,
    stopEpochs,
    helpers,
    delegatedRuns,
    publicResearch,
    timers,
    todoOperations,
    t3Code,
    skillProposals,
    interactions,
    credentialRequests,
    scheduleRuns,
    get scriptRuns() {
      return late.scriptRuns;
    },
    scheduleAuthorityChanged,
    inspectHarness,
    conversation,
    get acknowledgements() {
      return late.acknowledgements;
    },
    get dream() {
      return late.dream;
    },
    get continuations() {
      return late.continuations;
    },
    get settingCards() {
      return late.settingCards;
    },
    get reminderRequests() {
      return late.reminderRequests;
    },
    get automation() {
      return late.automation;
    },
    get conversationRequests() {
      return late.conversationRequests;
    },
  });
  const { isBusy, stopTree, stopRequestsOf, visibleIn, pauseSchedulesOf } = stopping;
  const { validateModel, deleteBot, exportBot, createBot, setBotModel, starterBotSeeded } =
    createBotAdmin({
      store,
      privacy,
      subscriptions,
      get choices() {
        return late.choices;
      },
      deletingBots,
      stopTree,
      piStorage,
      cloud,
      pages,
      policy,
      get dream() {
        return late.dream;
      },
      views,
      get histories() {
        return extra.histories;
      },
      stopEpochs,
      activeRuns,
      knowledgeQueries,
      knowledge,
      attachments,
      live,
      monitor,
      defaultModel,
      modelSettings,
      models,
      customProviders,
      interactions,
      openrouter,
      preferences,
    });
  const { clearConversation } = createConversationClear({
    store,
    privacy,
    deletingBots,
    clearingRoots,
    desks,
    live,
    stopTree,
    withdrawQueuedWrites: async (chatIds) =>
      withdrawWrites(
        (await inspectHarness()).submissions,
        (id) => late.harness.submission(id, ctx),
        ({ conversationId }) => !!conversationId && chatIds.includes(conversationId),
      ),
    startAfresh: async (chatId) => {
      const conversation = await late.harness.conversation(chatId, ctx);
      await conversation?.commit(
        (tx) =>
          tx.appendEntry(conversation.id as unknown as ConversationId, {
            kind: CLEARED_ENTRY,
            head: 'self',
          }),
        ctx,
      );
    },
    trackedRuns,
    get libraryPending() {
      return late.libraryPending;
    },
    submissionStarts,
    recaps,
    clearSettleMs,
    execution,
    piStorage,
    episodes,
    views,
    get histories() {
      return extra.histories;
    },
    activeRuns,
    knowledgeQueries,
    attachments,
    get attention() {
      return late.attention;
    },
    events,
    createReceipts: () => new ApplicationReceipts(store.db),
  });
  const { createChat, startChat, startTaskChat, ownerlessDelegatedChat } = createChats({
    store,
    privacy,
    interactions,
    piStorage,
    toolDefinitions: () => late.toolDefinitions,
    get harness() {
      return late.harness;
    },
  });
  return {
    isClearing,
    isBusy,
    stopTree,
    stopWorkSuperseded: stopping.stopWorkSuperseded,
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
  };
}
