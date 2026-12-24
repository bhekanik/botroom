import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { UtilityModelsStage } from './utility-models.ts';
import type { ConversationStage } from './conversation.ts';
import type { AdmissionStage } from './admission.ts';
import type { ToolsStage } from './tools.ts';
import type { HarnessStage } from './harness.ts';
export type BackgroundInput = Pick<
  Supplied,
  'dreamGenerate' | 'dreamTimeoutMs' | 'doctorOptions' | 'clock'
> &
  Pick<
    StoresStage,
    | 'store'
    | 'knowledge'
    | 'aboutYou'
    | 'memoryProposals'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'piStorage'
    | 'skills'
    | 'skillProposals'
    | 'interactions'
  > &
  Pick<ComputersStage, 'cloud' | 'connectors' | 'scheduleRuns'> &
  Pick<
    ProvidersStage,
    | 'appConnections'
    | 'subscriptionReconnects'
    | 'costs'
    | 'vault'
    | 'credentialRequests'
    | 'modelFallback'
    | 'webSearch'
  > &
  Pick<
    UtilityModelsStage,
    | 'utilityModels'
    | 'jobChoices'
    | 'dreamPreference'
    | 'chatOwner'
    | 'botOwner'
    | 'conversationLife'
  > &
  Pick<
    ConversationStage,
    | 'recaps'
    | 'workItems'
    | 'publicResearch'
    | 'compactions'
    | 'contextFacts'
    | 'constraints'
    | 'workScope'
    | 'inspectHarness'
    | 'submissionStarts'
    | 'activeTools'
    | 'events'
    | 'live'
    | 'isBusy'
    | 'stopTree'
    | 'pauseSchedulesOf'
    | 'createChat'
    | 'compactNow'
    | 'conversation'
    | 'monitor'
  > &
  Pick<
    AdmissionStage,
    | 'submit'
    | 'quietCards'
    | 'RETRY_FAILED'
    | 'RETRY_STALE'
    | 'retryTurn'
    | 'retryDoctorTurn'
    | 'retryState'
    | 'handoffState'
    | 'handoffRefusal'
    | 'handoffToolsRan'
    | 'resendHandoff'
    | 'retryView'
    | 'personRequested'
  > &
  Pick<ToolsStage, 'dreamEntry'> &
  Pick<HarnessStage, 'recoveryContext'>;
