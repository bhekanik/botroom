import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { UtilityModelsStage } from './utility-models.ts';
import type { ConversationStage } from './conversation.ts';
import type { AdmissionStage } from './admission.ts';
import type { HarnessStage } from './harness.ts';
import type { BackgroundStage } from './background.ts';
import type { NotificationsStage } from './notifications.ts';
import type { SweepsStage } from './sweeps.ts';
export type SurfaceInput = Pick<Supplied, 'directory'> &
  Pick<UtilityModelsStage, 'delegatedRuns'> &
  Pick<
    StoresStage,
    | 'store'
    | 'routineScripts'
    | 'chatOperationReferences'
    | 'messageReactions'
    | 'messageReplies'
    | 'requestDispatches'
    | 'connections'
    | 'knowledge'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'aboutYou'
    | 'peopleGraph'
    | 'memoryProposals'
    | 'viewSettings'
    | 'libraryLinks'
    | 'pagesConfig'
    | 'pages'
    | 'preferences'
    | 'botNames'
    | 'attachments'
    | 'attachmentCleanup'
    | 'skills'
    | 'skillProposals'
    | 'interactions'
    | 'resultLinks'
  > &
  Pick<
    ComputersStage,
    | 'cloud'
    | 'accessReviews'
    | 'todoOperations'
    | 'computerTools'
    | 'connectors'
    | 't3Code'
    | 'localTools'
    | 'scheduleRuns'
  > &
  Pick<
    ProvidersStage,
    | 'subscriptions'
    | 'subscriptionReconnects'
    | 'costs'
    | 'credentials'
    | 'vault'
    | 'media'
    | 'credentialRequests'
    | 'noteClientSurface'
    | 'clientSurface'
    | 'budgets'
    | 'openrouter'
    | 'customProviders'
    | 'voice'
    | 'outboundPhone'
    | 'webSearch'
    | 'homeAssistant'
    | 'appleHealth'
    | 'whatsapp'
    | 'appConnections'
    | 'mcpServers'
    | 'mail'
    | 'modelFallback'
    | 'usableModelsNow'
    | 'elsewhere'
  > &
  Pick<
    UtilityModelsStage,
    'delegatedModels' | 'backgroundView' | 'conversationLife' | 'completeBotSuggestion'
  > &
  Pick<
    ConversationStage,
    | 'recaps'
    | 'trackedRuns'
    | 'recapSweep'
    | 'conversationGoals'
    | 'workItems'
    | 'workControls'
    | 'goalRuns'
    | 'watches'
    | 'helpers'
    | 'compactions'
    | 'contextOf'
    | 'constraints'
    | 'desks'
    | 'record'
    | 'citations'
    | 'search'
    | 'wake'
    | 'modelSettings'
    | 'backgroundModels'
    | 'builtInDefault'
    | 'defaultModel'
    | 'inspectHarness'
    | 'activeRuns'
    | 'activeTools'
    | 'timers'
    | 'views'
    | 'events'
    | 'live'
    | 'stopRequestsOf'
    | 'stopTree'
    | 'stopWorkSuperseded'
    | 'deleteBot'
    | 'exportBot'
    | 'createBot'
    | 'setBotModel'
    | 'starterBotSeeded'
    | 'clearConversation'
    | 'createChat'
    | 'compactNow'
    | 'monitor'
    | 'transcript'
    | 'appendVoiceTranscript'
    | 'startVoiceCallChat'
    | 'postCallSummary'
  > &
  Pick<
    AdmissionStage,
    | 'inputEvidence'
    | 'recallSource'
    | 'knowledgeSources'
    | 'submit'
    | 'quietCards'
    | 'libraryPending'
    | 'followThroughRunner'
    | 'outsideTools'
    | 'appGuide'
    | 'retryTurn'
    | 'retryView'
  > &
  Pick<HarnessStage, 'automation' | 'conversationRequests' | 'userRequests'> &
  Pick<
    BackgroundStage,
    | 'groupRunner'
    | 'doctor'
    | 'connectorChecks'
    | 'contextSweep'
    | 'quietRules'
    | 'attention'
    | 'groupCloser'
    | 'groupSweep'
    | 'firstGroupSweep'
  > &
  Pick<
    NotificationsStage,
    | 'presence'
    | 'botNotifications'
    | 'botRoster'
    | 'devices'
    | 'apns'
    | 'liveActivities'
    | 'calls'
    | 'meetings'
    | 'push'
    | 'savedFiles'
  > &
  Pick<
    SweepsStage,
    | 'sweepTrust'
    | 'sweepRetention'
    | 'trustSweep'
    | 'firstAttentionSweep'
    | 'followThroughSweep'
    | 'taskSweep'
    | 'goalSweep'
    | 'openCardCheck'
    | 'firstTrustSweep'
    | 'pagesSweep'
    | 'firstPagesSweep'
  >;
