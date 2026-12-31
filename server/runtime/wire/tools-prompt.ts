import { approvedStarling } from '../../vault/index.ts';
import { createPromptInput } from '../../conversation/index.ts';
import { hasT3CodeWorker } from '../../tools/index.ts';
import { createUnderstandingGenerator } from '../../models/index.ts';
import { aboutYouKeys, KNOWLEDGE_STOPWORDS } from '../../memory/index.ts';
import type { Late } from './late.ts';
import type { ToolsInput } from './tools-options.ts';

const UNDERSTANDING_BUDGET_MS = 20_000;

export function wireToolPrompt(before: ToolsInput, late: Late) {
  const {
    understandingTimeoutMs,
    clock,
    store,
    execution,
    messageReplies,
    knowledge,
    policy,
    requesters,
    privacy,
    groups,
    aboutYou,
    peopleGraph,
    memoryProposals,
    attachments,
    piStorage,
    skills,
    budgets,
    openrouter,
    fallback,
    delegatedRuns,
    preferences,
    preparationEnabled,
    understandingEnabled,
    metered,
    inputGate,
    privateOwner,
    contextScope,
    recaps,
    conversationGoals,
    workItems,
    watches,
    publicResearch,
    compactions,
    constraints,
    backgroundModels,
    knowledgeQueries,
    followThroughScopes,
    followThroughs,
    preparations,
    requestBriefs,
    failedBriefs,
    stopEpochs,
    acknowledgementModel,
    monitor,
    savedInput,
    originOf,
    publicToolDefinitions,
    setRunReasoning,
  } = before;
  const { preparePrivateContext, coveredByCut, dreamEntry } = createPromptInput({
    store,
    attachments,
    piStorage,
    inputGate,
    clock,
    messageReplies,
    requesters,
    aboutYou,
    peopleGraph,
    aboutYouKeys: aboutYouKeys(aboutYou.db),
    memoryProposals,
    recaps,
    policy,
    knowledge,
    recallStopwords: KNOWLEDGE_STOPWORDS,
    savedFiles: before.libraryLinks.savedFiles,
    knowledgeQueries,
    groups,
    privacy,
    compactions,
    skills,
    publicResearch,
    publicToolDefinitions,
    hiddenTools: (account) => [
      ...before.appConnections.hiddenTools(account),
      ...(account && before.whatsapp.isConnected(account) ? [] : ['whatsapp_send']),
    ],
    tregEnabled: (account) => before.webSearch.tregEnabled(account),
    starlingAvailable: (account, botId) => !!approvedStarling(before.vault, { account, botId }),
    t3CodeAvailable: (account) => hasT3CodeWorker(execution.workers(), account),
    heartbeatsAvailable: () => Boolean(late.heartbeats?.hasAnyRows()),
    isHeartbeatTask: (chatId) => Boolean(late.heartbeats?.isHeartbeatTask(chatId)),
    botHasHeartbeat: (botId) => Boolean(late.heartbeats?.row(botId)),
    clientSurface: before.clientSurface,
    stopEpochs,
    followThroughScopes,
    followThroughs,
    contextScope,
    conversationGoals,
    workItems,
    watches,
    constraints,
    originOf,
    privateOwner,
    preparations,
    preparationEnabled,
    acknowledgementModel,
    requestBriefs,
    failedBriefs,
    understandingEnabled,
    understandingTimeoutMs,
    UNDERSTANDING_BUDGET_MS,
    backgroundModels,
    openrouter,
    budgets,
    fallback,
    monitor,
    savedInput,
    setRunReasoning,
    thinkingChosen: (chatId) => preferences.chatThinking(chatId).override !== null,
    understandingModels: createUnderstandingGenerator((scope) =>
      metered.utility(scope, 'understanding'),
    ),
    people: () => late.people?.() ?? [],
    get acknowledgements() {
      return late.acknowledgements;
    },
    get continuations() {
      return late.continuations;
    },
    assertDelegated: (chatId, run) => {
      delegatedRuns.assertParent(chatId, run.rootRunId);
      const task =
        delegatedRuns.ancestorTask(chatId, run.rootRunId) ??
        delegatedRuns.deliveryTask(run.requestId);
      if (delegatedRuns.missingTask(chatId, run.rootRunId))
        throw new Error('The original teammate task is missing. No provider request was sent.');
      if (!task && /^delegate-(?:task|slice|result)-/.test(run.requestId))
        throw new Error('The original teammate task is missing. No provider request was sent.');
      if (task) {
        if (task.parentChatId === chatId) delegatedRuns.assertTask(task);
        else delegatedRuns.assertActiveTask(task);
      }
    },
    get userRequests() {
      return late.userRequests;
    },
  });
  return { preparePrivateContext, coveredByCut, dreamEntry };
}
