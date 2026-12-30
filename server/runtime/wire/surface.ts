import type { SurfaceInput } from './surface-options.ts';
import { wireSnapshot } from './surface-snapshot.ts';
import { wireClose } from './surface-close.ts';
import { wireWhatsAppInbound } from './whatsapp-inbound.ts';
import { createWhatsAppVoiceNoteSynthesizer } from '../../connectors/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { preferredPersonName } from '../../voice/index.ts';
import { inferBotProfile } from '../../../contracts/index.ts';
import { buildBotGreetingPrompt, suggestBotProfile, summarizeBotPeer } from '../../bots/index.ts';
import { attachEndings } from '../../work/index.ts';
import type { Person } from '../../access/index.ts';
import type { Late } from './late.ts';

export function wireSurface(before: SurfaceInput, late: Late) {
  const {
    store,
    routineScripts,
    chatOperationReferences,
    messageReactions,
    messageReplies,
    requestDispatches,
    connections,
    knowledge,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    groupRunner,
    doctor,
    automation,
    aboutYou,
    peopleGraph,
    memoryProposals,
    viewSettings,
    libraryLinks,
    pagesConfig,
    pages,
    preferences,
    botNames,
    attachments,
    skills,
    skillProposals,
    interactions,
    resultLinks,
    cloud,
    accessReviews,
    todoOperations,
    computerTools,
    connectors,
    scheduleRuns,
    subscriptions,
    costs,
    credentials,
    vault,
    media,
    credentialRequests,
    budgets,
    openrouter,
    customProviders,
    voice,
    outboundPhone,
    webSearch,
    homeAssistant,
    appleHealth,
    whatsapp,
    appConnections,
    mcpServers,
    mail,
    modelFallback,
    usableModelsNow,
    delegatedModels,
    backgroundView,
    conversationLife,
    completeBotSuggestion,
    recaps,
    conversationGoals,
    workItems,
    workControls,
    goalRuns,
    watches,
    helpers,
    compactions,
    constraints,
    desks,
    record,
    citations,
    search,
    wake,
    modelSettings,
    backgroundModels,
    defaultModel,
    events,
    live,
    stopRequestsOf,
    stopTree,
    stopWorkSuperseded,
    deleteBot,
    exportBot,
    createBot,
    setBotModel,
    starterBotSeeded,
    clearConversation,
    createChat,
    compactNow,
    monitor,
    transcript,
    appendVoiceTranscript,
    startVoiceCallChat,
    postCallSummary,
    inputEvidence,
    recallSource,
    knowledgeSources,
    submit,
    quietCards,
    libraryPending,
    appGuide,
    retryTurn,
    conversationRequests,
    userRequests,
    connectorChecks,
    quietRules,
    attention,
    groupCloser,
    presence,
    botNotifications,
    botRoster,
    devices,
    apns,
    liveActivities,
    calls,
    meetings,
    push,
    savedFiles,
    sweepTrust,
    sweepRetention,
  } = before;
  function trustForChat(chatId: unknown, account = WORKSPACE_OWNER) {
    const chat = typeof chatId === 'string' ? store.chat(chatId) : null;
    const run = chat ? store.latestRun(chat.id) : null;
    const owns = (botId: string) => !privacy || privacy.ownsBot(account, botId);
    const capabilities =
      chat && owns(chat.botId)
        ? policy
            .capabilitiesFor(account, chat.botId)
            .map(({ id, sink, scope, dataClass, expiresAt, lastUsedAt }) => ({
              id,
              sink,
              scope,
              dataClass,
              expiresAt,
              lastUsedAt,
            }))
        : [];
    const approvalOnlyComputer = execution
      .workers()
      .some(
        (worker) =>
          !worker.revoked &&
          execution.access.account(worker.id) === account &&
          execution.access.level(worker.id) === 'full',
      );
    return {
      enabled: true,
      labels: run ? store.readLabels(run.rootRunId) : null,
      capabilities,
      flags: { approvalOnlyComputer },
    };
  }
  wireWhatsAppInbound({
    whatsapp,
    store,
    privacy,
    desks,
    resultLinks,
    voice,
    synthesizeVoiceNote: voice ? createWhatsAppVoiceNoteSynthesizer(voice) : null,
    attachments,
    attention,
    policy,
    execution,
    interactions,
    automation,
    stopTree,
    wakeContinuations: () => {
      void late.continuations.tickExternal().catch(() => {});
    },
    submit: (chatId, content, requestId, parentRun, options) =>
      submit(chatId, content, requestId, parentRun, {
        ...options,
        onAdmitted: (native) => {
          options.onAdmitted(native);
          if (native.kind === 'run' && native.inputKind === 'botroom.input') {
            chatOperationReferences.bindOwnerRun({
              account: options.account,
              chatId,
              nativeRequestId: native.requestId,
              runId: native.runId,
              source: 'whatsapp',
            });
          }
        },
      }),
    transcript,
    publicOrigin: () => pagesConfig.appOrigin || process.env.BOTROOM_PUBLIC_ORIGIN || null,
    personName: (account, chatId) => {
      let accountName: string | null = null;
      try {
        accountName =
          late
            .people()
            .find((entry) => entry.key === account)
            ?.name?.trim() || null;
      } catch {}
      let aboutBlock: string | null = null;
      try {
        if (aboutYou.applies(chatId, account).used) {
          aboutBlock = aboutYou.promptBlock(account, accountName) ?? null;
        }
      } catch {}
      return preferredPersonName(accountName, aboutBlock);
    },
  });
  return {
    pendingTeammateTask: (chatId: string) => before.delegatedRuns.pendingTeammates(chatId)(chatId),
    taskThreadsOf: (chatId: string) => [...scheduleRuns.tasksFor(chatId), ...wake.tasksFor(chatId)],
    sweepRetention,
    chatOperationReferences,
    messageReactions,
    messageReplies,
    requestDispatches,
    inputEvidence,
    trustForChat,
    transcript,
    quietCards,
    quietRules,
    resultLinks,
    deleteBot: async (...args: Parameters<typeof deleteBot>) => {
      const removed = await deleteBot(...args);
      const botId = args[0]?.botId;
      if (botId) late.webhooks?.deleteForBot(botId);
      return removed;
    },
    exportBot,
    clearConversation,
    credentials,
    userRequests,
    conversationRequests: (() => {
      live.after(conversationRequests, 'dismiss', () => live.touch());
      return conversationRequests;
    })(),
    media,
    pages,
    pagesConfig,
    vault,
    credentialRequests,
    noteClientSurface: before.noteClientSurface,
    clientSurface: before.clientSurface,
    wakeContinuations: () => {
      void late.continuations.tickExternal().catch(() => {});
    },
    store,
    viewSettings,
    botNames,
    desks,
    wake,
    goalRuns,
    requesters,
    privacy,
    skillProposals,
    groups,
    get groupRunner() {
      return groupRunner;
    },
    groupCloser,
    setPeople: (fn: () => Person[]) => {
      late.people = fn;
    },
    computerTools,
    people: () => late.people(),
    aboutYou,
    peopleGraph,
    memoryProposals,
    conversationGoals,
    workItems,
    watches,
    get standing() {
      return { run: late.arrivals.standing, actions: late.arrivals.actions };
    },
    workControls,
    workEndings: {
      attach: <Item extends { id: string }>(items: Item[]) => attachEndings(store.db, items),
    },
    constraints,
    helpers,
    compactions,
    compactNow,
    contextFlush: late.contextFlush,
    citations,
    search,
    record,
    trustRetention: { sweep: sweepTrust },
    knowledge,
    dream: late.dream,
    dreamAll: late.dreamAll,
    skills,
    appGuide,
    conversationLife,
    recaps,
    recallSource,
    attention,
    execution,
    policy,
    preferences,
    interactions,
    accessReviews,
    todoOperations,
    automation,
    webhooks: late.webhooks,
    webhookRunner: late.webhookRunner,
    heartbeats: late.heartbeats,
    heartbeatRunner: late.heartbeatRunner,
    settingCards: late.settingCards,
    botSettings: late.botSettings,
    draftSetting: late.draftSetting,
    reminderRequests: late.reminderRequests,
    cloud,
    subscriptions,
    attachments,
    connections,
    events,
    live,
    push,
    presence,
    devices,
    apns,
    liveActivities,
    calls,
    meetings,
    botNotifications,
    botRoster,
    costs,
    budgets,
    openrouter,
    customProviders,
    voice,
    outboundPhone,
    webSearch,
    homeAssistant,
    appleHealth,
    whatsapp,
    appConnections,
    mcpServers,
    mail,
    modelFallback,
    doctor,
    connectorChecks,
    delegatedModels,
    usableModelsNow,
    get models() {
      return late.choices;
    },
    modelSettings,
    backgroundModels,
    backgroundModelView: backgroundView,
    get preferred() {
      return defaultModel();
    },
    createBot,
    suggestBot: async (name: string, account: string = WORKSPACE_OWNER) => {
      const existingBotNames = store
        .bots()
        .filter((bot) => privacy.canSeeBot(account, bot.id))
        .map((bot) => bot.name);
      return suggestBotProfile({
        name,
        existingBotNames,
        completeModel: (systemPrompt, userPrompt, signal) =>
          completeBotSuggestion(account, systemPrompt, userPrompt, signal),
      });
    },
    setBotModel,
    starterBotSeeded,
    greetNewBot: async (
      botId: string,
      account: string = WORKSPACE_OWNER,
      options: { firstRun?: boolean; hasCustomInstructions?: boolean } = {},
    ) => {
      const bot = store.bot(botId);
      const chat = await desks.ensure(bot.id, account);
      if (store.latestRun(chat.id)) return chat;
      const peers = store
        .bots()
        .filter((other) => other.id !== bot.id && privacy.canSeeBot(account, other.id))
        .map((other) => summarizeBotPeer(other.name, other.instructions));
      const isConnected = (id: string) => {
        if (id === 'gmail') return appConnections.connected(account, 'gmail_search');
        if (id === 'google_calendar')
          return appConnections.connected(account, 'google_calendar_events');
        if (id === 'google_drive') return appConnections.connected(account, 'google_drive_search');
        if (id === 'google_sheets') return appConnections.connected(account, 'google_sheets_read');
        if (id === 'google_docs') return appConnections.connected(account, 'google_docs_read');
        if (id === 'github') return appConnections.connected(account, 'github_list_repos');
        if (id === 'apple_health') return appleHealth.view(account).connected;
        if (id === 'home_assistant') return Boolean(homeAssistant.host(account));
        if (id === 'computer') return execution.workers().some((worker) => !worker.revoked);
        return false;
      };
      const unconnectedApps: string[] = [];
      if (!isConnected('gmail')) unconnectedApps.push('Email (Gmail)');
      if (!isConnected('google_calendar')) unconnectedApps.push('Calendar (Google Calendar)');
      const inferred = inferBotProfile(
        bot.name,
        peers.map((peer) => peer.name),
      );
      const recommendedConnections = inferred.recommendedConnections.filter(
        (item) => !isConnected(item.id),
      );
      const person = late.people().find((entry) => entry.key === account);
      const prompt = buildBotGreetingPrompt({
        botName: bot.name,
        instructions: bot.instructions,
        firstRun: options.firstRun === true,
        hasCustomInstructions: options.hasCustomInstructions === true,
        peers,
        unconnectedApps,
        recommendedConnections,
        personName: person?.name ?? null,
      });
      await submit(chat.id, prompt, `bot-greeting-${bot.id}`, null, {
        source: 'internal',
        account,
      });
      return chat;
    },
    createChat,
    stopRequestsOf,
    monitor,
    submit,
    appendVoiceTranscript,
    startVoiceCallChat,
    postCallSummary,
    retryTurn,
    saveFile: savedFiles.save,
    knowledgeSources,
    stop: stopTree,
    stopWorkSuperseded,
    libraryCollected: (chatId: string) => libraryPending.get(chatId) ?? Promise.resolve(),
    deleteRequestItems: (input: Parameters<typeof connectors.deleteRequest>[0]) =>
      connectors.deleteRequest(input),
    requestSizes: (account: string, ids: string[]) => connectors.requestSizes(account, ids),
    removeSavedFile: (input: { account: string; id: string }) => {
      if (libraryLinks.isLink(input.id)) return libraryLinks.remove(input);
      const saved = savedFiles.remove(input);
      return saved.removed
        ? saved
        : libraryLinks.hideJobFile({
            ...input,
            canSee: (account, chatId) => privacy.canSeeChat(account, chatId),
          });
    },
    savedFilesOf: savedFiles.ownedBy,
    libraryLinks,
    routineScripts,
    scriptRuns: late.scriptRuns,
    ...wireSnapshot(before, late, { trustForChat }),
    ...wireClose(before, late),
  };
}
