import type { DEFAULT_COMPACTION_POLICY } from '@earendil-works/pi-durable';
import type { Cloud } from '../../computers/index.ts';
import type {
  LocalTools,
  WebSearch,
  JobSearch,
  HomeAssistant,
  createMediaProxy,
  createWebRead,
} from '../../tools/index.ts';
import type { createAdmission, RequestAcknowledgements } from '../../conversation/index.ts';
import type { Recaps, Dream } from '../../memory/index.ts';
import type { ArrivalLimits, WorkWatches, createWatchProbe } from '../../work/index.ts';
import type {
  SubscriptionAccounts,
  SubscriptionFetch,
  OpenRouter,
  CustomProviders,
  SignInRuntime,
  SubscriptionRuntime,
} from '../../models/index.ts';
import type { Voice } from '../../voice/index.ts';
import type { Doctor, DoctorNightly, DoctorJudge } from '../../doctor/index.ts';
import type { ConnectorChecks, AppConnections, WhatsAppOptions } from '../../connectors/index.ts';
import type { ConnectionSettings } from '../../http/index.ts';
import type { EventBus, Push, Apns } from '../../notifications/index.ts';
import type { Person } from '../../access/index.ts';
import type { ChatRow } from '../../store/index.ts';

export type ClassOptions<
  Class extends abstract new (...args: never[]) => unknown,
  Index extends number = 0,
> = NonNullable<ConstructorParameters<Class>[Index]>;
export type Options<Factory extends (...args: never[]) => unknown> = NonNullable<
  Parameters<Factory>[0]
>;
export type OpenedSubscription = Awaited<
  ReturnType<ClassOptions<typeof SubscriptionAccounts>['open']>
>;
export type SubscriptionChoice = Awaited<ReturnType<OpenedSubscription['choices']>>[number];
export type SuppliedSubscription =
  | { models: SubscriptionRuntime; choices?: undefined }
  | { models: SignInRuntime; choices: () => SubscriptionChoice[] | Promise<SubscriptionChoice[]> };
export type SuppliedModels =
  | { models?: undefined; modelChoices?: SubscriptionChoice[] }
  | { models: SubscriptionRuntime; modelChoices?: undefined }
  | { models: SignInRuntime; modelChoices: SubscriptionChoice[] };
export type Tell = (
  type: Parameters<EventBus['publish']>[0],
  data: Parameters<EventBus['publish']>[1],
  audience?: NonNullable<Parameters<EventBus['publish']>[2]>['audience'],
) => void;
export type DoctorOptions = ClassOptions<typeof Doctor, 1>;
export type PushOptions = ClassOptions<typeof Push>;
export type WatchProbe = ClassOptions<typeof WorkWatches, 1>['probe'];
export type JobCost = { chatId?: string | null; botId?: string | null } | null | undefined;
export type OwnerOf = (source: { chat: ChatRow | null; botId: string | null }) => string | null;
export type RuntimeOptions = SuppliedModels & {
  people?: () => Person[];
  subscriptionAccount?: (account: string) => SuppliedSubscription | Promise<SuppliedSubscription>;
  subscriptionFetch?: SubscriptionFetch | null;
  recapGenerate?: ClassOptions<typeof Recaps, 1>['generate'];
  recapTimeoutMs?: number;
  clearSettleMs?: number;
  dreamGenerate?: ClassOptions<typeof Dream, 2>['generate'];
  dreamTimeoutMs?: number;
  localTools?: LocalTools;
  cloudConfig?: ClassOptions<typeof Cloud, 1>['config'];
  cloudProvider?: ClassOptions<typeof Cloud, 1>['provider'];
  beforeAdmission?: Options<typeof createAdmission>['beforeAdmission'];
  connectionConfig?: ConstructorParameters<typeof ConnectionSettings>[1];
  keySecret?: string;
  openrouter?: Partial<ClassOptions<typeof OpenRouter>>;
  voice?: Partial<ClassOptions<typeof Voice>>;
  push?: Partial<Omit<PushOptions, 'apns'>> & { apns?: Partial<ClassOptions<typeof Apns>> };
  customProviders?: Partial<ClassOptions<typeof CustomProviders>>;
  doctor?: Partial<DoctorOptions> & {
    connectorChecks?: Partial<ClassOptions<typeof ConnectorChecks>>;
    nightly?: ClassOptions<typeof DoctorNightly, 2>;
    judge?: Partial<Pick<ClassOptions<typeof DoctorJudge, 2>, 'generate' | 'timeoutMs'>>;
  };
  everyday?: { fetch?: typeof fetch };
  webSearch?: Partial<ClassOptions<typeof WebSearch>>;
  jobSearch?: ClassOptions<typeof JobSearch>;
  homeAssistant?: Partial<ClassOptions<typeof HomeAssistant>>;
  whatsapp?: Partial<WhatsAppOptions>;
  appConnections?: Partial<ClassOptions<typeof AppConnections>>;
  media?: Options<typeof createMediaProxy>;
  pages?: { host?: string; appOrigin?: string };
  watches?: {
    probe?: WatchProbe;
    probeOptions?: Options<typeof createWatchProbe>;
    intervalMs?: number;
    arrivals?: Partial<ArrivalLimits>;
  };
  webRead?: Options<typeof createWebRead>;
  compaction?: Partial<typeof DEFAULT_COMPACTION_POLICY> | null;
  acknowledgements?: Partial<ClassOptions<typeof RequestAcknowledgements>> & { enabled?: boolean };
  understanding?: { enabled?: boolean };
  understandingTimeoutMs?: number;
  prepareRequests?: boolean;
  generationRetries?: number;
  toolsOnDemand?: boolean;
  clock?: () => number;
};

export type Supplied = {
  directory: string;
  suppliedPeople: RuntimeOptions['people'];
  suppliedModels: RuntimeOptions['models'];
  modelChoices: RuntimeOptions['modelChoices'];
  suppliedSubscriptionAccount: RuntimeOptions['subscriptionAccount'];
  subscriptionFetch: RuntimeOptions['subscriptionFetch'];
  recapGenerate: RuntimeOptions['recapGenerate'];
  recapTimeoutMs: RuntimeOptions['recapTimeoutMs'];
  clearSettleMs: Exclude<RuntimeOptions['clearSettleMs'], undefined>;
  dreamGenerate: RuntimeOptions['dreamGenerate'];
  dreamTimeoutMs: RuntimeOptions['dreamTimeoutMs'];
  suppliedLocalTools: RuntimeOptions['localTools'];
  cloudConfig: RuntimeOptions['cloudConfig'];
  cloudProvider: RuntimeOptions['cloudProvider'];
  beforeAdmission: RuntimeOptions['beforeAdmission'];
  connectionConfig: RuntimeOptions['connectionConfig'];
  keySecret: RuntimeOptions['keySecret'];
  openrouterOptions: Exclude<RuntimeOptions['openrouter'], undefined>;
  voiceOptions: Exclude<RuntimeOptions['voice'], undefined>;
  pushOptions: Exclude<RuntimeOptions['push'], undefined>;
  customProviderOptions: Exclude<RuntimeOptions['customProviders'], undefined>;
  doctorOptions: Exclude<RuntimeOptions['doctor'], undefined>;
  everydayOptions: Exclude<RuntimeOptions['everyday'], undefined>;
  webSearchOptions: Exclude<RuntimeOptions['webSearch'], undefined>;
  jobSearchOptions: Exclude<RuntimeOptions['jobSearch'], undefined>;
  homeAssistantOptions: Exclude<RuntimeOptions['homeAssistant'], undefined>;
  whatsappOptions: Exclude<RuntimeOptions['whatsapp'], undefined>;
  appConnectionOptions: Exclude<RuntimeOptions['appConnections'], undefined>;
  mediaOptions: Exclude<RuntimeOptions['media'], undefined>;
  pagesOptions: Exclude<RuntimeOptions['pages'], undefined>;
  watchOptions: Exclude<RuntimeOptions['watches'], undefined>;
  webReadOptions: Exclude<RuntimeOptions['webRead'], undefined>;
  compactionOptions: Exclude<RuntimeOptions['compaction'], undefined>;
  acknowledgementOptions: Exclude<RuntimeOptions['acknowledgements'], undefined>;
  understandingOptions: Exclude<RuntimeOptions['understanding'], undefined>;
  understandingTimeoutMs: RuntimeOptions['understandingTimeoutMs'];
  prepareRequests: Exclude<RuntimeOptions['prepareRequests'], undefined>;
  generationRetries: number;
  toolsOnDemand: boolean;
  clock: Exclude<RuntimeOptions['clock'], undefined>;
};
