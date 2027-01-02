import { isCallSummaryRun } from '../../policy/index.ts';
import { Type } from 'typebox';
import { createToolArtifactChecks } from './tool-artifact-checks.ts';
import { currentQuestionInput } from '../question-input.ts';
import {
  createFileCallScope,
  showHtmlTool,
  conversationToolGroups,
} from '../../conversation/index.ts';
import { botTools } from '../../bots/index.ts';
import { ORDINARY_SETTINGS, TRUST_SETTINGS } from '../../application/index.ts';
import { modelTools, SAME_MODEL_SETTING } from '../../models/index.ts';
import { toolEffect } from '../../policy/index.ts';
import { pageTools } from '../../pages/index.ts';
import { memoryTools, teammatesHolding } from '../../memory/index.ts';
import { skillTools } from '../../skills/index.ts';
import { vaultTools } from '../../vault/index.ts';
import { trustTools } from '../../trust/index.ts';
import { goalTools, workTools } from '../../work/index.ts';
import { connectorTools, createWhatsAppVoiceNoteSynthesizer } from '../../connectors/index.ts';
import { executionTools } from '../../execution/index.ts';
import { botComputerTools } from '../../computers/index.ts';
import { everydayTools, stampZone } from '../../tools/index.ts';
import { wireHelperStarts } from './helper-starts.ts';
import { createWhatsAppMediaResolver } from './whatsapp-outbound-media.ts';
import type { Late } from './late.ts';
import type { ToolsInput } from './tools-options.ts';

export function wireToolGroups(before: ToolsInput, late: Late) {
  const {
    store,
    execution,
    policy,
    requesters,
    privacy,
    groups,
    aboutYou,
    peopleGraph,
    memoryProposals,
    libraryLinks,
    pagesConfig,
    pages,
    accountOf,
    preferences,
    botNames,
    attachments,
    piStorage,
    skills,
    skillProposals,
    interactions,
    cloud,
    egressRefusals,
    accessReviews,
    connectors,
    vault,
    mail,
    usableModelsNow,
    modelFallback,
    modelName,
    delegatedModels,
    delegatedRuns,
    privateOwner,
    contextScope,
    conversationGoals,
    doneWhen,
    workItems,
    mandates,
    watches,
    helpers,
    publicResearch,
    webRead,
    constraints,
    record,
    search,
    attenuateFor,
    startHelperChat,
    childAuthority,
    stopEpochs,
    live,
    visibleIn,
    stopTree,
    createBot,
    conversation,
    monitor,
    recallSource,
    knowledgeCaptureSources,
    submit,
    scheduledRoot,
    isTaskRoot,
    appGuide,
    currentModel,
    originOf,
    humanTurn,
    interactiveTurn,
    personRequested,
    requestableModel,
    tool,
    trustOfRoot,
    initiativeRoot,
    heartbeatRoot,
    askForRefusedHosts,
  } = before;
  const fileCallScope = createFileCallScope({
    store,
    requesters,
    attachments,
    policy,
    contextScope,
    stopEpochs,
    accountOf,
    privacy,
  });
  const helperStarts = wireHelperStarts(before, late);
  const conversationTools = {
    showHtml: showHtmlTool({ tool, Type, deps: { vault, accountOf } }),
    ...conversationToolGroups({
      tool,
      Type,
      deps: {
        store,
        search,
        interactions,
        privacy,
        libraryLinks,
        privateOwner,
        accountOf,
        interactiveTurn: (chat) => humanTurn(chat) && !privacy.isGroupChat(chat.id),
        currentQuestionInput: currentQuestionInput(
          before,
          originOf,
          (root) => late.reminderRequests.words(root).words === 'person',
        ),
        monitor,
        rawEntries: before.rawEntries,
        fileCallScope,
        get continuations() {
          return late.continuations;
        },
        get conversationRequests() {
          return late.conversationRequests;
        },
        get userRequests() {
          return late.userRequests;
        },
        get workbookFiles() {
          return late.workbookFiles;
        },
        workbookOwner: (chat, run) =>
          chat.parentId && isCallSummaryRun(run, store.db)
            ? privateOwner(chat.parentId)
            : privateOwner(chat.id),
        get computerFiles() {
          return late.computerFiles;
        },
      },
    }),
  };
  const pageToolset = pageTools({
    tool,
    Type,
    deps: { pages, execution, store, vault, accountOf, trustOfRoot },
  });

  const memory = memoryTools({
    tool,
    Type,
    deps: {
      knowledge: before.knowledge,
      teammatesHolding: (chat, query) =>
        teammatesHolding(before.knowledge, chat.botId, query, {
          chatId: chat.id,
          teammates: store.bots().filter((bot) => privacy.botUsableIn(chat.id, bot.id)),
        }),
      recallSource,
      accountOf,
      knowledgeCaptureSources,
      store,
      constraints,
      humanTurn,
      stopEpochs,
      policy,
      aboutYou,
      people: peopleGraph,
      memoryProposals,
      monitor,
      live,
      get automation() {
        return late.automation;
      },
    },
  });

  const botToolset = botTools({
    tool,
    Type,
    store,
    privacy,
    botNames,
    preferences,
    skills,
    cloud,
    accountOf,
    visibleIn,
    appGuide,
    appOrigin: pagesConfig.appOrigin || process.env.BOTROOM_PUBLIC_ORIGIN || '',
    createBot: (input, account) => {
      const created = createBot(input, account) as { id?: string };
      if (created?.id && late.heartbeats?.hasAnyRows()) {
        late.heartbeats.seedOrientation([{ id: created.id, account }]);
      }
      return created;
    },
    ordinarySettings: ORDINARY_SETTINGS,
    trustSettings: TRUST_SETTINGS,
    get botSettings() {
      return late.botSettings;
    },
    get draftSetting() {
      return late.draftSetting;
    },
    get automation() {
      return late.automation;
    },
    get settingCards() {
      return late.settingCards;
    },
    get userRequests() {
      return late.userRequests;
    },
  });
  const modelToolset = modelTools({
    tool,
    Type,
    store,
    privacy,
    preferences,
    accountOf,
    usableModelsNow,
    modelFallback,
    currentModel,
    modelName,
    SAME_MODEL_SETTING,
    requestableModel,
    humanTurn,
  });
  const skillTool = skillTools({
    tool,
    Type,
    deps: { skills, skillProposals, humanTurn, groups, accountOf },
  });
  const vaultTool = vaultTools({
    tool,
    Type,
    deps: {
      store,
      credentialRequests: before.credentialRequests,
      vault,
      accountOf,
      onCardRequested: (chatId) => {
        cloud.clearNeedsHumanForChat(chatId);
      },
      get continuations() {
        return late.continuations;
      },
    },
  });
  const goal = goalTools({
    tool,
    Type,
    deps: {
      policy,
      store,
      workItems,
      mandates,
      accountOf,
      isTaskRoot,
      initiativeRoot,
      trustOfRoot,
      get continuations() {
        return late.continuations;
      },
    },
  });
  const trustTool = trustTools({
    tool,
    Type,
    deps: {
      policy,
      store,
      accessReviews,
      accountOf,
      trustOfRoot,
      initiativeRoot,
      scheduledRoot: (rootRunId) => !!scheduledRoot(rootRunId),
      ownComputer: (botId) => cloud.manager.enabled && cloud.admits(botId),
      get continuations() {
        return late.continuations;
      },
    },
  });

  const { checkArtifact, checkWorkArtifact } = createToolArtifactChecks(before);
  const work = workTools({
    tool,
    Type,
    deps: {
      checkArtifact,
      checkWorkArtifact,
      piStorage,
      conversationGoals,
      live,
      workItems,
      watches,
      accountOf,
      store,
      originOf,
      doneWhen,
      isTaskRoot,
      attenuateFor,
      helperStarts,
      helpers,
      stopEpochs,
      submit,
      stopTree,
      vault,
      policy,
      privacy,
      groups,
      monitor,
      conversation,
      botNames,
      delegatedRuns,
      delegatedModels,
      modelFallback,
      modelName,
      currentModel,
      requestableModel,
      personRequested,
      humanTurn,
      interactiveTurn,
      visibleIn,
      get arrivals() {
        return late.arrivals.access;
      },
      get standing() {
        return late.arrivals.standing;
      },
      privateOwner,
      contextScope,
      hasRoutineScript: (botId, account, name) => !!before.routineScripts.get(botId, account, name),
      get automation() {
        return late.automation;
      },
      get reminderRequests() {
        return late.reminderRequests;
      },
      get settingCards() {
        return late.settingCards;
      },
      get calls() {
        return late.calls;
      },
      outboundPhone: before.outboundPhone,
    },
  });

  const connected = connectorTools({
    tool,
    Type,
    deps: {
      suppliedLocalTools: before.suppliedLocalTools,
      todoOperations: before.todoOperations,
      execution,
      store,
      connectors,
      accountOf,
      browserTabs: before.browserTabs,
      mail,
      stopEpochs,
      policy,
      trustOfRoot,
      appConnections: before.appConnections,
      mcpServers: before.mcpServers,
      vault,
      appleHealth: before.appleHealth,
      whatsapp: before.whatsapp,
      resolveWhatsAppMedia: createWhatsAppMediaResolver(before),
      synthesizeWhatsAppVoiceNote: before.voice
        ? createWhatsAppVoiceNoteSynthesizer(before.voice)
        : null,
      publicOrigin: () => pagesConfig.appOrigin || process.env.BOTROOM_PUBLIC_ORIGIN || null,
      assertPrivate: before.assertPrivateConnection,
      scheduledRoot,
      initiativeRoot,
      heartbeatRoot,
      inboxOffer: (account, chatId, mailboxes) =>
        interactiveTurn(store.chat(chatId))
          ? late.arrivals.offer(account, chatId, mailboxes)
          : null,
      zone: () => stampZone(store.settings().timezone).zone,
      get continuations() {
        return late.continuations;
      },
    },
  });
  const executionGroup = executionTools({
    tool,
    Type,
    deps: {
      execution,
      accountOf,
      vault,
      store,
      trustOfRoot,
      mail,
      stopEpochs,
      privateWorkerSkillAudience: (chatId, account) => {
        const audience = privacy.chatAudience(chatId);
        return (
          !privacy.isGroupChat(chatId) &&
          privacy.chatOwner(chatId) === account &&
          audience.size === 1 &&
          audience.has(account)
        );
      },
      get continuations() {
        return late.continuations;
      },
      t3Code: before.t3Code,
    },
  });
  const computers = botComputerTools({
    tool,
    Type,
    deps: {
      fileCallScope,
      cloud,
      accountOf,
      clientSurface: before.clientSurface,
      vault,
      publicResearch,
      trustOfRoot,
      egressRefusals,
      store,
      policy,
      askForRefusedHosts,
      get continuations() {
        return late.continuations;
      },
      get computerFiles() {
        return late.computerFiles;
      },
    },
  });
  const everyday = everydayTools({
    tool,
    Type,
    deps: {
      accountOf,
      policy,
      startHelperChat,
      publicResearch,
      helpers,
      record,
      submit,
      cloud,
      childAuthority,
      trustOfRoot,
      initiativeRoot,
      webRead,
      store,
      webSearch: before.webSearch,
      jobSearch: before.jobSearch,
      homeAssistant: before.homeAssistant,
      clock: before.clock,
      currency: before.currency,
      weather: before.weather,
      toolEffect,
      watchSearchSetup: (chatId, run, provider) =>
        late.blockedRequests.watch(chatId, run, {
          kind: 'search-key',
          operation: 'web_search',
          provider,
        }),
    },
  });
  return {
    conversationTools,
    pageToolset,
    memory,
    botToolset,
    modelToolset,
    skillTool,
    vaultTool,
    goal,
    trustTool,
    work,
    connected,
    executionGroup,
    computers,
    everyday,
  };
}
