import type { createRuntime } from '../runtime/index.ts';
import type {
  createChatApplication,
  createComputerApplications,
  createDreamApplications,
  createMemoryApplications,
  createProviderApplications,
  createScheduleApplications,
  createSettingsApplications,
  createSurfaceApplications,
  createTrustApplications,
  createVaultApplications,
} from '../application/index.ts';
import type { replyTrust } from '../trust/index.ts';

export type Runtime = Awaited<ReturnType<typeof createRuntime>>;
export type RuntimeOf<Factory> = Factory extends (options: infer Options) => unknown
  ? Options extends { runtime: infer Needed }
    ? Needed
    : never
  : never;
export type ApplicationRuntime = RuntimeOf<typeof createMemoryApplications> &
  RuntimeOf<typeof createComputerApplications> &
  RuntimeOf<typeof createSettingsApplications> &
  RuntimeOf<typeof createTrustApplications> &
  RuntimeOf<typeof createVaultApplications> &
  RuntimeOf<typeof createScheduleApplications> &
  RuntimeOf<typeof createDreamApplications> &
  RuntimeOf<typeof createProviderApplications> &
  RuntimeOf<typeof createSurfaceApplications>;
export type ServerRuntime = Pick<
  Runtime,
  | 'aboutYou'
  | 'apns'
  | 'appConnections'
  | 'appendVoiceTranscript'
  | 'startVoiceCallChat'
  | 'postCallSummary'
  | 'attachments'
  | 'attention'
  | 'automation'
  | 'botNames'
  | 'botNotifications'
  | 'botRoster'
  | 'budgets'
  | 'calls'
  | 'chatOperationReferences'
  | 'citations'
  | 'clearConversation'
  | 'cloud'
  | 'computerTools'
  | 'connections'
  | 'constraints'
  | 'createBot'
  | 'suggestBot'
  | 'greetNewBot'
  | 'starterBotSeeded'
  | 'credentialRequests'
  | 'noteClientSurface'
  | 'clientSurface'
  | 'wakeContinuations'
  | 'credentials'
  | 'deleteBot'
  | 'desks'
  | 'devices'
  | 'liveActivities'
  | 'dream'
  | 'dreamAll'
  | 'events'
  | 'execution'
  | 'exportBot'
  | 'groupCloser'
  | 'groups'
  | 'inputEvidence'
  | 'knowledge'
  | 'live'
  | 'media'
  | 'meetings'
  | 'monitor'
  | 'peopleGraph'
  | 'outboundPhone'
  | 'messageReactions'
  | 'pages'
  | 'pagesConfig'
  | 'policy'
  | 'preferences'
  | 'presence'
  | 'privacy'
  | 'push'
  | 'quietCards'
  | 'recaps'
  | 'requestDispatches'
  | 'requesters'
  | 'resultLinks'
  | 'routineScripts'
  | 'scriptRuns'
  | 'search'
  | 'setPeople'
  | 'skillProposals'
  | 'stop'
  | 'stopRequestsOf'
  | 'store'
  | 'submit'
  | 'subscriptions'
  | 'transcript'
  | 'vault'
  | 'voice'
  | 'webhooks'
  | 'webhookRunner'
  | 'heartbeats'
  | 'heartbeatRunner'
  | 'workControls'
> &
  Partial<
    Pick<
      Runtime,
      | 'pendingTeammateTask'
      | 'chatRows'
      | 'people'
      | 'workItems'
      | 'userRequests'
      | 'conversationRequests'
      | 'conversationGoals'
    >
  >;
export type HttpRuntime = Omit<ApplicationRuntime, 'transcript' | 'connections'> & ServerRuntime;
export type TrustEntries = Parameters<typeof replyTrust>[0];
export type ReplyTrust = ReturnType<typeof replyTrust>;
export type Thrown =
  | {
      name?: unknown;
      code?: unknown;
      message?: string;
      stack?: string;
      status?: unknown;
      apiCode?: unknown;
    }
  | null
  | undefined;
export type RuntimeSnapshot = Awaited<ReturnType<Runtime['snapshot']>>;
export type SnapshotChat = RuntimeSnapshot['chats'][number] & { groupId?: string | null };
export type SnapshotBot = RuntimeSnapshot['bots'][number] & {
  roster?: Awaited<ReturnType<ChatDependencies['readState']>>['bots'][number]['roster'];
};
export type Snapshot = Pick<RuntimeSnapshot, 'settings' | 'view' | 'connectorChecks'> & {
  bots: SnapshotBot[];
  chats: SnapshotChat[];
};
export type ChatDependencies = Parameters<typeof createChatApplication>[0];
