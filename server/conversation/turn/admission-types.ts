import type { MessageQuoteValue } from '../../../contracts/index.ts';
import type { ChatRow, RunRow, Store } from '../../store/index.ts';
import type { PrivateAdmissionPort } from './private-admission-port.ts';
import type { AcceptedInput, InputReceiptRow } from '../attachment-rows.ts';
import type { ConversationRecord } from '../record/conversation-record.ts';
import type { PiEntry } from '../record/pi-entry.ts';
import type { AdmissionNotification } from './native-admission.ts';
import type {
  AcceptedSubmission,
  FollowThroughScope,
  ParentRun,
  PiContext,
  PiStorage,
  PiSubmission,
  SteeringInputs,
} from './pi-turn.ts';

export type SelectedModel = { provider: string; model: string };
export type Words = 'person' | 'token';
type ItemExecution = { workItemId: string; generation: number };
export type SubmitOptions = {
  source?: string;
  words?: Words;
  tokenName?: string | null;
  attachmentIds?: string[];
  account?: string;
  model?: SelectedModel | null;
  retryOf?: string | null;
  retryFrom?: readonly string[];
  edited?: boolean;
  handoffResend?: boolean;
  onAdmitted?: AdmissionNotification | null;
  labelsOf?: string | null;
  reply?: MessageQuoteValue | null;
  endedSlice?: string | null;
  workExecution?: ItemExecution;
  workParentRunId?: string;
};
export type Submit = (
  chatId: string,
  content: string,
  requestId: string,
  parentRun?: ParentRun | null,
  options?: SubmitOptions,
) => Promise<AcceptedSubmission>;
export type SubmissionStart = {
  workExecution?: ItemExecution;
  requestId: string;
  content: string;
  source: string;
  words: string;
  account: string;
  model: unknown;
  retryOf: unknown;
  retryFrom: unknown;
  edited: boolean;
  handoffResend: boolean;
  reply: unknown;
  attachmentIds: string[];
  promise: Promise<AcceptedSubmission> | null;
};
export type PolicyDecision = { decision: string; reason?: string };
export type PublicResearch = { brief: string; account: string; deadline: number };
export type ScheduledTask = {
  requestId: string;
  account: string;
  model: string;
  scheduleState: string;
};
export type GroupDelivery = { quote: unknown; ownerText: string };
export type ContinuationRow = { rootRunId: string; status: string };
export type ToolDefinition = { name: string; deferred?: true };
export type TurnConversation = {
  abort(context: PiContext): Promise<unknown>;
  configure(
    settings: {
      model: { provider: string; modelId: string };
      thinkingLevel: 'low' | 'medium' | 'high';
      tools: ToolDefinition[] | null;
    },
    context: PiContext,
  ): Promise<unknown>;
  submit(
    input: {
      type: 'input';
      content: unknown;
      requestId: string;
      whenBusy: 'reject' | 'steer';
      entry: { kind: string; data: Record<string, unknown> };
    },
    context: PiContext,
  ): Promise<PiSubmission>;
};
export type Release = (referenceId: string, chatId: string) => unknown;
export type AdmissionDeps<
  Scheduled extends ScheduledTask = ScheduledTask,
  Delivery extends GroupDelivery = GroupDelivery,
> = {
  itemExecutions?: {
    assert(scope: ItemExecution | null | undefined): void;
    bind(runId: string, scope: ItemExecution | null | undefined): void;
  };
  store: Pick<
    Store,
    | 'db'
    | 'chat'
    | 'run'
    | 'latestRun'
    | 'finishRun'
    | 'beginRun'
    | 'readmitUnsubmitted'
    | 'thread'
    | 'requestLabels'
    | 'markLabels'
    | 'log'
    | 'sliceNumber'
  >;
  delegatedRuns?: {
    admission(
      chatId: string,
      requestId: string,
      rootRunId: string | undefined,
    ): { requester: string; deadline: number } | null;
    prepareInput(
      chatId: string,
      requestId: string,
      rootRunId: string | undefined,
      content: string,
    ): string;
    steerable(childChatId: string, account: string): boolean;
  };
  deletingBots: Set<string>;
  clearingRoots: Set<string>;
  isClearing: (chatId: string) => boolean;
  submissionStarts: Map<string, SubmissionStart>;
  stopEpochs: { get(chatId: string): number | undefined };
  contextScope: (chatId: string) => string;
  followThroughScopes: Map<string, FollowThroughScope>;
  followThroughs: Pick<
    PrivateAdmissionPort,
    'observe' | 'original' | 'assertCurrent' | 'inherit' | 'settleObserved'
  >;
  privateOwner: (chatId: string) => string | null | undefined;
  privacy: {
    canSendIn(account: string, chatId: string): boolean;
    canSeeChat(account: string, chatId: string): boolean;
  };
  publicResearch: {
    get(chatId: string): PublicResearch | null | undefined;
    assertCurrent(chatId: string): unknown;
  };
  scheduleRuns: {
    forTask(chatId: string): Scheduled | null | undefined;
    get(requestId: string): Scheduled | null | undefined;
    admitted(requestId: string, runId: string, supersededRunId?: string | null): void;
  };
  vault: {
    leaks(account: string, content: string): boolean;
    redactor?(account: string): ((text: string) => string) | null;
  };
  SECRET_IN_MESSAGE: string;
  groups: {
    groupOfChat(chatId: string): unknown;
    backingChats(): { has(chatId: string): boolean };
  };
  transcript: (chatId: string) => Promise<{ entries?: PiEntry[] | null }>;
  monitor?: (chatId: string) => Promise<unknown>;
  conversation: (chatId: string) => Promise<TurnConversation>;
  scheduleEligible: (scheduled: Scheduled | null | undefined) => boolean;
  policy: {
    decide(request: { action: string; resource?: string }, bots: string[]): PolicyDecision;
    given: {
      noteOwner(
        rootRunId: string,
        text: unknown,
        tabsScope?: { chatId: string; botId: string; account: string },
      ): unknown;
    };
    conversationalRevoke(
      content: string,
      chatId: string,
      run: RunRow,
    ): { [field: string]: unknown; id?: string; payload?: { kind?: unknown } | null } | null;
  };
  attachments: {
    acceptedInput(chatId: string, requestId: string): AcceptedInput | null;
    validate(chatId: string, ids: string[], model: unknown): unknown;
    admit(run: RunRow, content: string, ids: string[], selected: SelectedModel): InputReceiptRow;
    admitSteering(
      run: RunRow,
      requestId: string,
      content: string,
      account: string,
      scope: unknown,
      ids?: string[],
    ): AcceptedInput;
  };
  isBusy: (chatId: string) => Promise<boolean>;
  beforeAdmission?:
    | ((request: { chatId: string; requestId: string; source: string }) => unknown)
    | null;
  interactions: { release: Release };
  credentialRequests: { release: Release };
  todoOperations: { release(operationId: string): { chatId: string } | null | undefined };
  delegatedModels: { forRun(chatId: string, rootRunId: string | undefined): SelectedModel | null };
  preferences: {
    chatModel(chatId: string): { effective: SelectedModel };
    chatThinking(chatId: string): { override: 'low' | 'medium' | 'high' | null };
  };
  requesters: {
    root(rootRunId: string): string;
    recordRun(rootRunId: string, account: string): unknown;
  };
  openrouter: { assertRunnable(account: string, model: string): Promise<unknown> };
  modelFallback: { chain(account: string): SelectedModel[] };
  customProviders: {
    assertRunnable(account: string, provider: string, model: string): unknown;
    piModel(provider: string, model: string, account: string): unknown;
  };
  validateModel: (provider: string, model: string, account: string) => unknown;
  fallback: { resolve(account: string, ref: SelectedModel, run: null): { skip?: unknown } };
  sameModelReady: (account: string, selected: SelectedModel) => Promise<unknown> | unknown;
  guardedModels: { getModel(provider: string, model: string): unknown };
  activeRuns: Map<string, string>;
  helpers: {
    steerable(chatId: string, account: string): boolean;
  };
  messageReplies: {
    admit(chatId: string, requestId: string, reply: MessageQuoteValue | null): unknown;
  };
  doneWhen: {
    set(rootRunId: string, doneWhen: string | null): unknown;
    get(rootRunId: string): unknown;
  };
  correctWorkOwner?: (run: RunRow, content: string, token: string, account: string) => void;
  desks: {
    recordMessage(
      chatId: string,
      run: RunRow,
      content: string,
      origin: { source: string; account: string; tokenName?: string | null },
    ): unknown;
  };
  recording: (chatId: string, write: () => unknown) => unknown;
  record: Pick<ConversationRecord, 'result'>;
  publicToolDefinitions: () => ToolDefinition[];
  skills: { admit(run: RunRow, botId: string): unknown };
  cloud: { renewTask(chatId: string, rootRunId: string): Promise<unknown> };
  knowledgeQueries: Map<string, string>;
  timers: Map<string, NodeJS.Timeout>;
  preparations: { begin(runId: string): AbortController };
  recaps: { prepare(chatId: string, runId: string, account: string): unknown };
  conversationLife: { touch(chatId: string): unknown };
  closingRuns: Set<string>;
  steering: SteeringInputs;
  piStorage: PiStorage;
  live: { touch(): unknown };
  latestOfRequest: (chatId: string, rootRunId: string) => RunRow | undefined;
  isTaskRoot: (chat: ChatRow, rootRunId: string) => boolean;
  trackRun: (chatId: string, run: RunRow, submission: PiSubmission) => unknown;
  armTimer: (chatId: string) => unknown;
  originOf: (runId: string) => string | undefined;
  assertHandoffResend: (
    chatId: string,
    requestId: string,
    request: {
      account: string;
      source: string;
      parentRun: ParentRun | null;
      retryOf: string | null;
    },
  ) => unknown;
  ownWords: (rootRunId: string | undefined) => boolean;
  initiativeRoot: (rootRunId: string) => unknown;
  heartbeatRoot?: (rootRunId: string) => unknown;
  isHeartbeatTask?: (chatId: string) => boolean;
  heartbeatTaskTrigger?: (chatId: string) => string | null;
  standingTools: (chatId: string) => readonly string[];
  hiddenTools?: (account: string) => readonly string[];
  readonly RETRY_FAILED: readonly string[];
  readonly RETRY_STALE: string;
  readonly toolDefinitions: Map<string, ToolDefinition>;
  readonly dream: {
    start(
      source: { chatId: string; requestId: string },
      authority: undefined,
      options: { onAdmitted: AdmissionNotification | null },
    ): { id: string };
    wait(jobId: string): Promise<{ status: string } | undefined>;
  };
  readonly groupRunner: {
    inputForDelivery(
      chatId: string,
      requestId: string,
      account: string,
      facts: { retryOf: string | null; edited: boolean; content: string },
    ): Delivery | null | undefined;
    admitInput: (runId: string, delivery: Delivery) => unknown;
  } | null;
  readonly automation: { approvedPrompt(requestId: string): string | null | undefined };
  readonly continuations: {
    assertNativeDelivery(jobId: string, chatId: string, parentRun: ParentRun | null): unknown;
    watchExternal(kind: 'decision', id: string, chatId: string, run: RunRow): unknown;
  };
  readonly blockedRequests: {
    assertDelivery(id: string, chatId: string, parentRun: ParentRun | null): unknown;
  };
  readonly reminderRequests: {
    record(
      run: RunRow,
      content: string,
      source: string,
      words: { words: Words; tokenName: string | null },
    ): unknown;
  };
  readonly acknowledgements: {
    prepare(request: {
      runId: string;
      chatId: string;
      botId: string;
      account: string;
      content: string;
      signal: AbortSignal;
      assertCurrent: () => void;
    }): unknown;
    cancel(runId: string): unknown;
  };
  readonly statusNarrator?: {
    prepare(request: {
      runId: string;
      rootRunId?: string;
      chatId: string;
      botId: string;
      account: string;
      content: string;
      signal: AbortSignal;
      assertCurrent: () => void;
      redact?: ((text: string) => string) | null;
    }): unknown;
    cancel(runId: string): unknown;
  };
  readonly harness: { submission(id: string, context: PiContext): Promise<PiSubmission> };
};
export type PerformOptions = Omit<SubmitOptions, 'source' | 'attachmentIds' | 'account'>;
