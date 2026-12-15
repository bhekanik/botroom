import type { createOutsideReads } from './tool-wrapper-reads.ts';
import type { HelperHandOff } from './stall-watch.ts';
import type { createOutsideSource } from './tool-wrapper-source.ts';

import type { Context } from '@earendil-works/chord';
import type { TSchema } from '@earendil-works/pi-ai';
import type { ToolExecutionApi, ToolRegistration } from '@earendil-works/pi-durable';
import type { Cloud } from '../computers/index.ts';
import type { StopEpochs } from '../conversation/index.ts';
import type { Execution } from '../execution/index.ts';
import type { Preferences } from '../identity/index.ts';
import type { LiveUpdates } from '../notifications/index.ts';
import type { Policy, StoredAuthority, TodoOperations } from '../policy/index.ts';
import type { BotRow, ChatRow, RunRow, Store } from '../store/index.ts';
import type { PublicResearch } from '../tools/index.ts';
import type { Privacy } from '../access/index.ts';
import type { Vault } from '../vault/index.ts';
import type {
  BlockedRequests,
  Continuations,
  Helpers,
  ReminderRequests,
  ScheduleRuns,
} from '../work/index.ts';
export type ToolOutput = {
  output: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
};
export type ToolApi = Omit<ToolExecutionApi, 'conversationId' | 'taskId'> & {
  conversationId: string;
  taskId: string;
};
export type ToolCapture = {
  run: RunRow;
  stopEpoch: number;
  taskId: string;
  page: PageExpectation;
  crossing: ToolCrossing | null;
  route: string;
};
export type ToolRoute = (args: Record<string, unknown>, chat: ChatRow, bot: BotRow) => string;
export type ToolHandler<Args> = (
  args: Args,
  api: ToolApi,
  context: Context,
  chat: ChatRow,
  bot: BotRow,
  capture: ToolCapture,
) => unknown;
export type ToolFactory = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  execute: ToolHandler<Args>,
  safe?: boolean,
  route?: ToolRoute,
  effect?: { kind: 'pure_local_read' },
) => ToolRegistration;
export type ToolCrossing = {
  decision: string;
  reason?: string;
  destination?: string | string[] | null;
  cardId?: string;
  ownBrowser?: boolean;
  card?: { id: string; status: string; payload?: { grantOnly?: unknown } | null } | null;
};
export type CodedError = { code?: unknown; runId: string };
export type PageState = Awaited<ReturnType<Cloud['pageState']>>;
export type PageExpectation = NonNullable<PageState>['expect'] | null;
export type RootTrust = {
  labels: ReturnType<Store['requestLabels']>;
  untrusted: ReturnType<Store['readUntrusted']>;
  unattended: boolean;
  workItem: string | null;
};
export type OutsideSource = { kind: string; name: string; confidentiality: 'public' | 'private' };
export type CallArgs = {
  jobId: string;
  bot: string;
  botId?: string;
  requested?: string;
  account?: string;
  accountId?: string;
  messageRef: string;
  needs?: string;
  profile?: string;
  setting: PreferenceSetting;
  instructions?: unknown;
  value?: unknown;
  expectedRevision?: number;
  command: string;
  cwd?: string | null;
  url?: string;
  spreadsheet?: string;
  brief: string;
  action?: { type?: string; op?: string; credential?: unknown; [field: string]: unknown };
};
export type CallResult =
  | {
      status?: unknown;
      id?: string;
      ok?: unknown;
      url?: unknown;
      error?: unknown;
      jobId?: string;
      account?: unknown;
      image?: { mimeType?: unknown; data?: unknown };
      formCheck?: string;
    }
  | null
  | undefined;
export type PreferenceSetting = keyof ReturnType<Preferences['inspect']>['revisions'];
export type ScheduledTask = NonNullable<ReturnType<ScheduleRuns['forTask']>>;
export type ChildAuthority = {
  kind: 'teammate' | 'helper';
  authority: StoredAuthority | null;
  task?: boolean;
} | null;
export type ToolWrapperDeps = {
  savedInput?(chatId: string, run: RunRow): Promise<string | null>;
  toolsOnDemand: boolean;
  standingTools(chatId: string): readonly string[];
  isTrustedWebhookTask?(chatId: string): boolean;
  isHeartbeatTask?(chatId: string): boolean;
  heartbeatTaskTrigger?(chatId: string): string | null;
  itemExecutions?: import('../work/index.ts').ItemExecutions;
  store: Store;
  execution: Execution;
  policy: Policy;
  privacy: Privacy;
  preferences: Preferences;
  vault: Vault;
  cloud: Cloud;
  helpers: Helpers;
  publicResearch: PublicResearch;
  scheduleRuns: ScheduleRuns;
  stopEpochs: StopEpochs;
  todoOperations: TodoOperations;
  live: LiveUpdates;
  endedSlices: Map<string, string>;
  activeTools: Map<string, ToolProgress>;
  runningTools: Map<string, ToolProgress[]>;
  readonly statusNarrator?: { recordTool(chatId: string, runId: string, label: string): void };
  accountOf(chat: ChatRow): string;
  originOf(runId: unknown): string | undefined;
  scheduledRoot(rootRunId: string): { scheduleId: string; chatId: string } | null;
  scheduleEligible(scheduled: ScheduledTask | null | undefined): boolean;
  childAuthority(chat: ChatRow, rootRunId: string): ChildAuthority;
  continuesAtSliceEnd(chat: ChatRow, run: RunRow | undefined): boolean;
  checkedPublicResearch(
    args: CallArgs,
    run: RunRow,
    chat: ChatRow,
    bot: BotRow,
    stopEpoch: number,
    signal: AbortSignal | undefined,
  ): Promise<PublicReview | null>;
  suppliedLocalTools: unknown;
  text(value: unknown): ToolOutput;
  readonly reminderRequests: ReminderRequests;
  readonly continuations: Continuations;
  readonly blockedRequests: BlockedRequests;
  readonly helperStarts: HelperHandOff;
};
export type ToolProgress = { tool: string; label?: string };
export type PublicReview = { review: unknown; authorization: { id: string } | null };
export type HostRequest = {
  args: Pick<CallArgs, 'jobId' | 'action'>;
  chat: ChatRow;
  bot: Pick<BotRow, 'id'>;
  run: Pick<RunRow, 'rootRunId' | 'deadline'> | null | undefined;
  unattended: boolean;
};
export type PermissionDecision = {
  decision: string;
  reason?: string;
  ruleId?: string | null;
  destination?: string | string[] | null;
};

export type ToolExecutorContext = Pick<
  ToolWrapperDeps,
  | 'store'
  | 'policy'
  | 'privacy'
  | 'preferences'
  | 'vault'
  | 'cloud'
  | 'helpers'
  | 'publicResearch'
  | 'scheduleRuns'
  | 'stopEpochs'
  | 'todoOperations'
  | 'live'
  | 'endedSlices'
  | 'activeTools'
  | 'runningTools'
  | 'accountOf'
  | 'scheduledRoot'
  | 'scheduleEligible'
  | 'childAuthority'
  | 'continuesAtSliceEnd'
  | 'checkedPublicResearch'
  | 'suppliedLocalTools'
  | 'text'
> & {
  initiativeRoot(rootRunId: unknown): boolean;
  heartbeatRoot(rootRunId: unknown): boolean;
  trustOfRoot(rootRunId: string | null | undefined): RootTrust;
  readsOutside: ReturnType<typeof createOutsideReads>['readsOutside'];
  outsideSource: ReturnType<typeof createOutsideSource>['outsideSource'];
};
