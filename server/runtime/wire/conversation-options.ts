import type { Supplied } from './options.ts';
import type { StoresStage } from './stores.ts';
import type { ComputersStage } from './computers.ts';
import type { ProvidersStage } from './providers.ts';
import type { UtilityModelsStage } from './utility-models.ts';
export type ConversationInput = Pick<
  Supplied,
  | 'recapGenerate'
  | 'recapTimeoutMs'
  | 'clearSettleMs'
  | 'watchOptions'
  | 'webReadOptions'
  | 'compactionOptions'
  | 'acknowledgementOptions'
  | 'clock'
> &
  Pick<
    StoresStage,
    | 'store'
    | 'routineScripts'
    | 'watchSources'
    | 'standingActions'
    | 'standingGrants'
    | 'knowledge'
    | 'execution'
    | 'policy'
    | 'requesters'
    | 'privacy'
    | 'groups'
    | 'aboutYou'
    | 'memoryProposals'
    | 'pages'
    | 'accountOf'
    | 'preferences'
    | 'attachments'
    | 'piStorage'
    | 'skillProposals'
    | 'interactions'
    | 'resultLinks'
  > &
  Pick<ComputersStage, 'cloud' | 'accessReviews' | 'todoOperations' | 't3Code' | 'scheduleRuns'> &
  Pick<
    ProvidersStage,
    | 'subscriptions'
    | 'guardedModels'
    | 'models'
    | 'costs'
    | 'providerKeys'
    | 'vault'
    | 'credentialRequests'
    | 'openrouter'
    | 'customProviders'
    | 'mail'
    | 'appConnections'
    | 'fallback'
    | 'usableModels'
    | 'routesNow'
    | 'modelFallback'
    | 'budgets'
  > &
  Pick<
    UtilityModelsStage,
    | 'delegatedRuns'
    | 'preparationEnabled'
    | 'metered'
    | 'jobOf'
    | 'utilityModels'
    | 'offeredFor'
    | 'runnableTarget'
    | 'dreamingModel'
    | 'jobChoices'
    | 'chatOwner'
    | 'botOwner'
    | 'privateOwner'
    | 'contextScope'
  >;
