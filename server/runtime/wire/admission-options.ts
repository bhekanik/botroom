import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { UtilityModelsStage } from './utility-models.ts';
import type { ConversationStage } from './conversation.ts';
export type AdmissionInput = Pick<
  Supplied,
  'suppliedLocalTools' | 'beforeAdmission' | 'toolsOnDemand'
> &
  Pick<UtilityModelsStage, 'delegatedRuns'> &
  Pick<ConversationStage, 'createChat' | 'ownerlessDelegatedChat'> &
  Pick<
    StoresStage,
    | 'store'
    | 'chatOperationReferences'
    | 'messageReplies'
    | 'requestDispatches'
    | 'weather'
    | 'currency'
    | 'knowledge'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'libraryLinks'
    | 'accountOf'
    | 'preferences'
    | 'attachments'
    | 'piStorage'
    | 'skills'
    | 'interactions'
    | 'resultLinks'
  > &
  Pick<ComputersStage, 'cloud' | 'todoOperations' | 'scheduleRuns'> &
  Pick<
    ProvidersStage,
    | 'guardedModels'
    | 'vault'
    | 'credentialRequests'
    | 'openrouter'
    | 'customProviders'
    | 'jobSearch'
    | 'modelFallback'
    | 'fallback'
    | 'routesFor'
    | 'modelName'
    | 'usableModelsNow'
    | 'appConnections'
    | 'whatsapp'
  > &
  Pick<
    UtilityModelsStage,
    'delegatedModels' | 'metered' | 'conversationLife' | 'privateOwner' | 'contextScope'
  > &
  Pick<
    ConversationStage,
    | 'recaps'
    | 'doneWhen'
    | 'workItems'
    | 'helpers'
    | 'publicResearch'
    | 'desks'
    | 'record'
    | 'citations'
    | 'recording'
    | 'childAuthority'
    | 'deletingBots'
    | 'clearingRoots'
    | 'submissionStarts'
    | 'followThroughScopes'
    | 'activeRuns'
    | 'knowledgeQueries'
    | 'timers'
    | 'preparations'
    | 'closingRuns'
    | 'steering'
    | 'endedSlices'
    | 'trackedRuns'
    | 'activeTools'
    | 'runningTools'
    | 'followThroughs'
    | 'stopEpochs'
    | 'live'
    | 'scheduleEligible'
    | 'deliverSchedule'
    | 'isClearing'
    | 'isBusy'
    | 'stopTree'
    | 'validateModel'
    | 'conversation'
    | 'monitor'
    | 'transcript'
    | 'checkResultLinks'
  >;
