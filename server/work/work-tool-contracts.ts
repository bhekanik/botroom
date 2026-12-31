import type { PiEntry } from '../conversation/index.ts';
import type { Context } from '@earendil-works/chord/context';
import type { Type as TypeBuilder, Static, TSchema } from 'typebox';
import type { Tx } from '@earendil-works/pi-durable';
import type { BotRow, ChatRow, RunRow, Store } from '../store/index.ts';
import type { Helpers } from './bounded-helpers.ts';
import type { HelperStarts } from './helper-start.ts';
import type { DelegatedAuthority, DelegatedRuns } from './delegated-runs.ts';
import type { DelegationRequest, toolEffect } from '../policy/index.ts';
import type { Calls } from '../notifications/index.ts';
import type { OutboundPhone } from '../voice/index.ts';
import type { DoneWhen } from './done-when.ts';
import type { ReminderRequests, TimezoneCards } from './reminder-requests.ts';
import type { Automation, Schedule } from './schedules/automation.ts';
import type { ScheduleRunRow, ScheduleRuns } from './schedules/schedule-runs.ts';
import type { ArrivalSource, ArrivalWatchSpec } from './arrivals/arrival-source.ts';
import type { StandingRun } from './arrivals/standing-run.ts';
import type { ConversationGoals } from './todo-list.ts';
import type { WorkWatches } from './watches.ts';
import type { WorkItems } from './work-items.ts';

type CapturedRun = Pick<RunRow, 'id' | 'rootRunId' | 'deadline' | 'created'>;
type ToolCapture = { run: CapturedRun; stopEpoch: number };
export type ToolApi = {
  taskId: string;
  commit<Result>(change: (tx: Tx) => Result | Promise<Result>, context: Context): Promise<Result>;
};
type ToolHandler<Args> = (
  args: Args,
  api: ToolApi,
  context: Context,
  chat: ChatRow,
  bot: BotRow,
  capture: ToolCapture,
) => unknown;
type ToolFactory<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  execute: ToolHandler<Static<Schema>>,
  safe?: boolean,
) => Tool;
type RequestContextMemo = {
  runId: string;
  rootRunId: string;
  deadline: number;
  stopEpoch: number;
  account: string;
  version: unknown;
  steeringVersion: unknown;
};
type PiTask = {
  owner?: string;
  kind?: string;
  memos?: { 'botroom.request-context'?: RequestContextMemo };
};
export type ModelChoice = { provider: string; id: string; name: string };
type ModelAttempt = {
  provider: string;
  model: string;
  failure?: string | null;
  at?: unknown;
  [field: string]: unknown;
};
export type SettledTurn = { status: string; reason?: string; answer?: number };
type WorkToolsDeps = {
  piStorage: { task(taskId: string, context: Context): Promise<PiTask | null | undefined> };
  conversationGoals: Pick<ConversationGoals, 'capture' | 'replace' | 'row' | 'forChat'>;
  live: { touch(): void };
  workItems: Pick<WorkItems, 'catalog' | 'teamCatalog' | 'open' | 'update' | 'close' | 'outcome'>;
  watches: Pick<WorkWatches, 'attach' | 'set' | 'remove'>;
  accountOf: (chat: { id: string }) => string;
  store: Store;
  originOf: (runId: string) => unknown;
  doneWhen: Pick<DoneWhen, 'get'>;
  checkArtifact: (
    chat: ChatRow,
    capture: ToolCapture,
    doneWhen: string | null,
    evidence: string | undefined,
    signal?: AbortSignal,
  ) => Promise<() => void>;
  checkWorkArtifact: (
    chat: ChatRow,
    capture: ToolCapture,
    id: string,
    evidence: string | undefined,
    signal?: AbortSignal,
    pick?: string,
  ) => Promise<{ rootRunId: string; doneWhen?: string; assertCurrent(): void } | null>;
  isTaskRoot: (chat: ChatRow, rootRunId: string) => boolean;
  attenuateFor: (
    chat: ChatRow,
    run: CapturedRun,
    account: string,
    request: DelegationRequest,
  ) => DelegatedAuthority;
  helperStarts: Pick<HelperStarts, 'start' | 'resume'>;
  helpers: Pick<Helpers, 'report'>;
  stopEpochs: { get(chatId: string): number | undefined };
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parent: RunRow | null,
    options?: { source: string; account: string; labelsOf: string; workParentRunId?: string },
  ) => Promise<{ wait(context: Context): Promise<SettledTurn> }>;
  stopTree: (chatId: string) => Promise<unknown>;
  vault: { redactor(account: string): ((text: string) => string) | null | undefined };
  policy: {
    decide(
      effect: { action: string } | ReturnType<typeof toolEffect>,
      principals: string[],
    ): { decision: string; reason?: string };
  };
  privacy: {
    botUsableIn(chatId: string, botId: string): boolean;
    chatAudience(chatId: string): Set<string>;
    ownsBot(account: string, botId: string): boolean;
  };
  groups: { groupOfChat(chatId: string): unknown };
  standing: Pick<StandingRun, 'run'>;
  arrivals: {
    label(chatId: string, botId: string, account: string, source: ArrivalSource): string;
    check(chatId: string, spec: ArrivalWatchSpec, account: string): unknown;
  };
  monitor: (chatId: string) => Promise<{ entries: Pick<PiEntry, 'kind' | 'data' | 'model'>[] }>;
  conversation: (chatId: string) => Promise<{
    commit<Result>(change: (tx: Tx) => Result | Promise<Result>, context: Context): Promise<Result>;
  }>;
  botNames: { renamedNote(requested: unknown, target: BotRow): string | null | undefined };
  delegatedRuns: Pick<
    DelegatedRuns,
    'reserve' | 'attach' | 'finish' | 'release' | 'openTask' | 'open' | 'busyTask' | 'steerable'
  >;
  privateOwner: (chatId: string) => string | null | undefined;
  contextScope: (chatId: string) => string | null | undefined;
  delegatedModels: {
    set(
      chatId: string,
      model: { provider: string; model: string },
      by: { rootRunId: string; senderBotId: string },
    ): void;
    clear(chatId: string): void;
  };
  modelFallback: { attempts(runId: string | undefined): ModelAttempt[] };
  modelName: (account: string, model: { provider: string; model: string }) => string;
  currentModel: (chat: ChatRow) => ModelChoice;
  requestableModel: (
    chat: ChatRow,
    model: { provider: string; id: string },
    options: { paid: boolean },
  ) => Promise<ModelChoice>;
  personRequested: (chat: ChatRow) => boolean;
  humanTurn: (chat: ChatRow) => boolean;
  interactiveTurn: (chat: ChatRow) => boolean;
  visibleIn: (chat: ChatRow) => { schedules: (list: Schedule[]) => Schedule[] };
  hasRoutineScript(botId: string, account: string, name: string): boolean;
  readonly automation: Pick<
    Automation,
    | 'list'
    | 'create'
    | 'requester'
    | 'botSpec'
    | 'prepareChanges'
    | 'applyChanges'
    | 'proposeChanges'
    | 'propose'
  >;
  readonly reminderRequests: Pick<ReminderRequests, 'fulfill' | 'intent' | 'scheduleAsked'>;
  readonly settingCards: TimezoneCards;
  readonly calls?: Pick<
    Calls,
    'accountCallsOn' | 'queuedRequestCall' | 'armRequestCall' | 'botCallsOn' | 'ringCall'
  > | null;
  readonly outboundPhone?: Pick<OutboundPhone, 'placeCall' | 'settings'> | null;
};
export type WorkToolOptions<Tool> = {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: WorkToolsDeps;
};
