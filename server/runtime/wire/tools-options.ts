import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { UtilityModelsStage } from './utility-models.ts';
import type { ConversationStage } from './conversation.ts';
import type { AdmissionStage } from './admission.ts';
export type ToolsInput = Pick<
  Supplied,
  'suppliedLocalTools' | 'compactionOptions' | 'understandingTimeoutMs' | 'clock' | 'toolsOnDemand'
> &
  Pick<AdmissionStage, 'resolveReviewModel'> &
  Pick<ConversationStage, 'rawEntries'> &
  Pick<
    StoresStage,
    | 'store'
    | 'routineScripts'
    | 'messageReplies'
    | 'weather'
    | 'currency'
    | 'knowledge'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'aboutYou'
    | 'peopleGraph'
    | 'memoryProposals'
    | 'libraryLinks'
    | 'pagesConfig'
    | 'pages'
    | 'accountOf'
    | 'preferences'
    | 'botNames'
    | 'attachments'
    | 'piStorage'
    | 'skills'
    | 'skillProposals'
    | 'interactions'
  > &
  Pick<
    ComputersStage,
    | 'cloud'
    | 'egressRefusals'
    | 'accessReviews'
    | 'todoOperations'
    | 'connectors'
    | 'browserTabs'
    | 't3Code'
    | 'localTools'
    | 'scheduleRuns'
  > &
  Pick<
    ProvidersStage,
    | 'costs'
    | 'vault'
    | 'credentialRequests'
    | 'budgets'
    | 'openrouter'
    | 'outboundPhone'
    | 'voice'
    | 'webSearch'
    | 'jobSearch'
    | 'homeAssistant'
    | 'appleHealth'
    | 'whatsapp'
    | 'assertPrivateConnection'
    | 'appConnections'
    | 'mcpServers'
    | 'mail'
    | 'requestOf'
    | 'setRunReasoning'
    | 'fallback'
    | 'usableModelsNow'
    | 'modelFallback'
    | 'modelName'
    | 'clientSurface'
  > &
  Pick<
    UtilityModelsStage,
    | 'delegatedModels'
    | 'delegatedRuns'
    | 'preparationEnabled'
    | 'understandingEnabled'
    | 'metered'
    | 'inputGate'
    | 'privateOwner'
    | 'contextScope'
  > &
  Pick<
    ConversationStage,
    | 'recaps'
    | 'conversationGoals'
    | 'workScope'
    | 'doneWhen'
    | 'workItems'
    | 'mandates'
    | 'watches'
    | 'helpers'
    | 'publicResearch'
    | 'compactions'
    | 'webRead'
    | 'constraints'
    | 'record'
    | 'search'
    | 'recording'
    | 'attenuateFor'
    | 'startHelperChat'
    | 'childAuthority'
    | 'backgroundModels'
    | 'registry'
    | 'knowledgeQueries'
    | 'followThroughScopes'
    | 'preparations'
    | 'requestBriefs'
    | 'followThroughs'
    | 'failedBriefs'
    | 'stopEpochs'
    | 'live'
    | 'scheduleEligible'
    | 'acknowledgementModel'
    | 'visibleIn'
    | 'stopTree'
    | 'createBot'
    | 'conversation'
    | 'monitor'
  > &
  Pick<
    AdmissionStage,
    | 'recallSource'
    | 'knowledgeCaptureSources'
    | 'submit'
    | 'savedInput'
    | 'scheduledRoot'
    | 'isTaskRoot'
    | 'appGuide'
    | 'currentModel'
    | 'originOf'
    | 'humanTurn'
    | 'interactiveTurn'
    | 'personRequested'
    | 'requestableModel'
    | 'publicToolDefinitions'
    | 'tool'
    | 'trustOfRoot'
    | 'initiativeRoot'
    | 'heartbeatRoot'
    | 'askForRefusedHosts'
  >;
