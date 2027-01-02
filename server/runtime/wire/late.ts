import type { Harness } from '@earendil-works/pi-durable';
import type { Dream, DreamAll } from '../../memory/index.ts';
import type {
  RequestEnd,
  SettingCards,
  ContextFlush,
  RequestAcknowledgements,
  LiveStatusNarrator,
  ConversationRequests,
  UserRequests,
  createSavedFiles,
  createAdmission,
  createRunTracking,
  ConversationRecord,
  DeskMessages,
} from '../../conversation/index.ts';
import type { createDesks } from '../../bots/index.ts';
import type { createGroupRunner } from '../../groups/index.ts';
import type { Person } from '../../access/index.ts';
import type {
  Automation,
  ArrivalAccess,
  ArrivalRunner,
  InboxOffer,
  StandingActions,
  StandingGrants,
  StandingRun,
  WatchSources,
  WebhookRunner,
  WebhookStore,
  HeartbeatStore,
  HeartbeatRunner,
  ReminderRequests,
  Continuations,
  BlockedRequests,
  ScriptRuns,
} from '../../work/index.ts';
import type { Doctor, DoctorNightly, DoctorJudge } from '../../doctor/index.ts';
import type { BackgroundModels } from '../../models/index.ts';
import type { LiveUpdates, Attention, Calls } from '../../notifications/index.ts';
import type { ComputerFileHandoff } from '../../computers/index.ts';
import type { PiHarness } from '../pi-boundary.ts';
import type { createToolWrapper } from '../tool-wrapper.ts';
import type { HelperStarts } from '../../work/index.ts';
import type { SubscriptionChoice, Tell } from './options.ts';
import type { BotSettings } from '../../application/index.ts';
import type { BotSettingsStage } from './bot-settings.ts';

type RunTracking = ReturnType<typeof createRunTracking>;
type ToolWrapper = ReturnType<typeof createToolWrapper>;

export type Late = {
  itemExecutions?: import('../../work/index.ts').ItemExecutions;
  requestEnd: RequestEnd | null;
  groupRunner: ReturnType<typeof createGroupRunner> | null;
  people: () => Person[];
  automation: Automation;
  webhooks: WebhookStore;
  webhookRunner: WebhookRunner;
  heartbeats: HeartbeatStore;
  heartbeatRunner: HeartbeatRunner;
  arrivals: {
    sources: WatchSources;
    access: ArrivalAccess;
    runner: ArrivalRunner;
    standing: StandingRun;
    offer: InboxOffer;
    actions: StandingActions;
    grants: StandingGrants;
  };
  settingCards: SettingCards;
  reminderRequests: ReminderRequests;
  continuations: Continuations;
  blockedRequests: BlockedRequests;
  dream: Dream;
  contextFlush: ContextFlush;
  dreamAll: DreamAll;
  doctor: Doctor;
  doctorNightly: DoctorNightly;
  doctorJudge: DoctorJudge;
  tell: Tell;
  choices: SubscriptionChoice[];
  acknowledgements: RequestAcknowledgements;
  statusNarrator?: LiveStatusNarrator;
  harness: Harness & PiHarness;
  closing: boolean;

  isPersonRequestRun: RunTracking['isPersonRequestRun'];
  isTaskRoot: RunTracking['isTaskRoot'];
  live: LiveUpdates;
  record: ConversationRecord;
  deskMessage: DeskMessages;
  desks: ReturnType<typeof createDesks>;
  backgroundModels: BackgroundModels;
  submit: ReturnType<typeof createAdmission>['submit'];
  initiativeRoot: ToolWrapper['initiativeRoot'];
  heartbeatRoot: ToolWrapper['heartbeatRoot'];
  toolDefinitions: ToolWrapper['toolDefinitions'];
  trailOf: ToolWrapper['trailOf'];
  attention: Attention;
  conversationRequests: ConversationRequests;
  libraryPending: RunTracking['libraryPending'];
  originOf: (runId: unknown) => string | undefined;
  userRequests: UserRequests;
  workbookFiles: ReturnType<typeof createSavedFiles>;
  computerFiles: ComputerFileHandoff;
  botSettings: BotSettings;
  draftSetting: BotSettingsStage['draftSetting'];
  helperStarts: HelperStarts;
  calls: Calls;
  scriptRuns: ScriptRuns;
};
