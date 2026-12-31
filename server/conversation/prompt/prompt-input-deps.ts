import type { inputEnrichment, InputFiles, InputGate } from './input-enrichment.ts';
import type { discoveryForPrompt } from '../../skills/index.ts';
import type { PiModel } from '../../models/index.ts';
import type { Store, RunRow } from '../../store/index.ts';
import type { PrivateAdmissionPort } from '../turn/private-admission-port.ts';
import type { SummaryScope } from '../compaction/compactions.ts';
import type { PiEntry } from '../record/pi-entry.ts';
import type { QuoteReplies } from './message-quote-context.ts';
import type { ClientSurface } from '../client-surface.ts';

import type { AskUnderstanding, RequestBrief } from '../turn/request-understanding.ts';
import type { GivenAddresses } from '../../trust/index.ts';

type PolicyDecision = { decision: string };
type RecalledNote = {
  id: string;
  title: string;
  body: string;
  sources: unknown[];
  links: unknown[];
};
type ModelRef = { provider: string; model: string };
type RequestContextMemo = {
  runId: string;
  rootRunId: string;
  deadline: number;
  account: string | null;
  version: unknown;
  stopEpoch: number;
  steeringVersion: number;
};
export type ContextApi = Parameters<ReturnType<typeof inputEnrichment>>[1] & {
  memo(name: string, value: RequestContextMemo, context: unknown): Promise<RequestContextMemo>;
};
type ContextBlock = {
  context(chatId: string, account: string | null, rootRunId?: string | null): string | null;
};
export type PromptInputDeps = {
  assertDelegated?: (chatId: string, run: { rootRunId: string; requestId: string }) => void;
  store: Pick<Store, 'chat' | 'run' | 'latestRun' | 'settings' | 'log' | 'db' | 'markLabels'>;
  attachments: InputFiles & { steeringVersion(chatId: string, runId: string): number };
  piStorage: Parameters<typeof inputEnrichment>[1];
  inputGate: Pick<InputGate, 'approve'>;
  clock: () => number;
  messageReplies: QuoteReplies;
  requesters: {
    root(rootRunId: string): string;
    recorded(rootRunId: string): string | null;
    accountsInChat(chatId: string): Array<string | null>;
  };
  aboutYou: {
    applies(chatId: string, account: string): { used: unknown };
    promptBlock(account: string, name: string | undefined): string;
  };
  peopleGraph?: {
    changeKey(account: string): string;
    promptBlock(account: string): string | null;
  };
  aboutYouKeys: {
    changes(account: string): number;
    savedHere(account: string, chatId: string): number;
  };
  recaps: {
    forRequest(chatId: string, account: string): Promise<unknown>;
    promptBlock(brief: unknown, timezone: string | null): string;
    stored(chatId: string): { runId: string; scope: unknown } | null | undefined;
    shown(chatId: string, account: string): unknown;
  };
  policy: {
    decide(request: { action: string; resource: string }, bots: string[]): PolicyDecision;
    given: Pick<GivenAddresses, 'tabsRequested'>;
  };
  knowledge: {
    search(
      botId: string,
      query: string,
      options: { limit: number; scope: { chatId: string } },
    ): RecalledNote[];
    recent?(botId: string, options: { limit: number; scope: { chatId: string } }): RecalledNote[];
  };
  recallStopwords: ReadonlySet<string>;
  savedFiles(
    account: string,
    botId: string,
    chatId: string,
  ): { name: string; artifactId: string }[];
  knowledgeQueries: { get(chatId: string): string | undefined };
  groups: {
    groupOfChat(chatId: string): unknown;
    windows?: { recordNotes(runId: string, notes: { id: string; title: string }[]): void };
  };
  privacy: {
    chatAudience(chatId: string): Iterable<string>;
    canSeeChat(account: string, chatId: string): boolean;
  };
  compactions: {
    summaryScope(chatId: string, fingerprint: string): SummaryScope | undefined;
    cuts(chatId: string): number;
  };
  skills: {
    accountsOfCall(chatId: string, callId: string): string[];
    discovery(
      runId: string | null | undefined,
      botId: string,
    ): Parameters<typeof discoveryForPrompt>[0];
  };
  publicResearch: {
    get(chatId: string): unknown;
    assertCurrent(chatId: string): { brief: string; account?: string };
  };
  tregEnabled?: (account: string) => boolean;
  publicToolDefinitions: () => Array<{ name: unknown; description: unknown; parameters: unknown }>;
  hiddenTools?: (account: string | null) => readonly string[];
  starlingAvailable?: (account: string, botId: string) => boolean;
  t3CodeAvailable?: (account: string | null) => boolean;
  heartbeatsAvailable?: () => boolean;
  isHeartbeatTask?: (chatId: string) => boolean;
  botHasHeartbeat?: (botId: string) => boolean;
  clientSurface?: (chatId: string) => ClientSurface | null;
  stopEpochs: { get(chatId: string): number | undefined };
  followThroughScopes: { get(requestId: string): { scope?: unknown } | undefined };
  followThroughs: Pick<
    PrivateAdmissionPort,
    'original' | 'assertCurrent' | 'saveCompletionBrief' | 'completionExpected' | 'completionBrief'
  >;
  contextScope: (chatId: string) => unknown;
  conversationGoals: ContextBlock;
  workItems: ContextBlock & {
    contextWithIds?(
      chatId: string,
      account: string | null,
    ): { text: string | null; shownIds: string[] };
  };
  watches: ContextBlock & {
    contextWithIds?(
      chatId: string,
      account: string | null,
    ): { text: string | null; shownIds: string[] };
  };
  constraints: ContextBlock & { ruleKey(chatId: string, account: string): string };
  memoryProposals: ContextBlock;
  originOf: (runId: string) => string | undefined;
  privateOwner: (chatId: string) => string | null | undefined;
  preparations: { current(runId: string): { signal: AbortSignal } };
  preparationEnabled: unknown;
  acknowledgementModel: (chatId: string) => PiModel | null | undefined;
  requestBriefs: {
    get(key: string): RequestBrief | undefined;
    set(key: string, brief: RequestBrief): unknown;
  };
  failedBriefs: { has(key: string): boolean; add(key: string): unknown };
  understandingEnabled: unknown;
  understandingTimeoutMs?: number | null;
  UNDERSTANDING_BUDGET_MS: number;
  backgroundModels: {
    effective(account: string, job: 'understanding'): ModelRef | null | undefined;
  };
  openrouter: {
    catalog(account: string): Promise<unknown>;
    capReached(account: string): boolean;
    householdCapReached(account: string): boolean;
  };
  budgets: { overallReached(account: string): boolean };
  fallback: { resolve(account: string, target: ModelRef, run: null): { model?: PiModel | null } };
  monitor: (
    chatId: string,
  ) => Promise<{ entries?: PiEntry[] | null }> | { entries?: PiEntry[] | null };
  savedInput: (chatId: string, run: RunRow) => Promise<string | null> | string | null;
  setRunReasoning?: (runId: string, level: 'low' | 'medium' | 'high') => void;
  thinkingChosen?: (chatId: string) => boolean;
  understandingModels: (scope: {
    account: string;
    chatId: string;
    botId: string;
    runId: string;
    valid: () => boolean;
  }) => AskUnderstanding;
  people: () => Array<{ key: string; name?: string }>;
  readonly acknowledgements: {
    start(runId: string, model: PiModel): unknown;
    plan(runId: string, text: string | null): unknown;
  };
  readonly continuations: {
    lateResults(chatId: string, rootRunId: string, account: string): (string | null)[];
  };
  readonly userRequests: { context(chatId: string, account: string | null): unknown };
};
