import type { Store } from '../../store/index.ts';
import type { PiEntry } from '../record/pi-entry.ts';
import type { LibraryLinks } from '../library-links.ts';
import type { ResultLinks } from '../result-links.ts';
import type { ConversationRecord } from '../record/conversation-record.ts';
import type { ApprovalCard } from '../record/quiet-replies.ts';
import type { Submit } from './admission-types.ts';
import type { FollowThroughScope, PiContext, SliceEnd, SteeringInputs } from './pi-turn.ts';
import type { RunRow } from '../../store/index.ts';

type RunOutcome = {
  outcome?: string;
  nextAction?: unknown;
  evidence?: unknown;
  wakeAt?: unknown;
  workItemId?: unknown;
};
type OpenItem = { title: unknown; status: unknown; nextAction?: unknown; evidence?: unknown };
export type ScheduledTask = { requestId: string; account: string };
export type NudgeItem = { id: string; revision: number };
type ItemExecution = { workItemId: string; generation: number };
export type SliceStart = 'stalled' | 'cancelled' | 'busy' | 'started' | 'failed' | undefined;
export type RunTrackingDeps<Scheduled extends ScheduledTask = ScheduledTask> = {
  delegatedRuns?: {
    childTask(chatId: string, rootRunId: string): { id: string; requestId: string } | undefined;
    assertTask(task: { requestId: string }): void;
    open(rootRunId: string): boolean;
    continueAfter(chatId: string, rootRunId: string, runId: string): void;
    continued(requestId: string, runId: string): void;
  };
  store: Pick<
    Store,
    | 'db'
    | 'chat'
    | 'thread'
    | 'log'
    | 'tx'
    | 'finishSlice'
    | 'finishRun'
    | 'latestRun'
    | 'slicesOf'
    | 'sliceToolCalls'
    | 'sliceNumber'
  >;
  steering: SteeringInputs;
  closingRuns: Set<string>;
  endedSlices: Map<string, SliceEnd>;
  followThroughScopes: Map<string, FollowThroughScope>;
  timers: Map<string, NodeJS.Timeout>;
  trackedRuns: Map<string, Promise<void>>;
  activeRuns: Map<string, string>;
  submissionStarts?: { has(chatId: string): boolean };
  stopEpochs: { get(chatId: string): number | undefined };
  monitor: (chatId: string) => Promise<{ entries: PiEntry[] }>;
  modelFallback: {
    recordFailure(runId: string, failure: { kind: string; provider: unknown }): void;
    attempts(runId: string): { outcome: string; provider: string; model: string }[];
  };
  doneWhen: { get(rootRunId: string): string | null };
  requesters: { root(rootRunId: string): string };
  privacy: {
    isGroupChat(chatId: string): boolean;
    canSendIn(account: string, chatId: string): boolean;
  };
  libraryLinks: Pick<LibraryLinks, 'addLink'>;
  resultLinks: Pick<ResultLinks, 'removals'>;
  record: Pick<ConversationRecord, 'reply' | 'deskOf' | 'result'>;
  recording: (chatId: string, write: () => unknown) => unknown;
  privateOwner: (chatId: string) => string | null | undefined;
  contextScope: (chatId: string) => string | null | undefined;
  requestDispatches: { hasUncertainty(runId: string): boolean };
  workItems: {
    executions?: {
      held(runId: string): boolean;
      reference(reference: string): ItemExecution | undefined;
      referenceHeld(reference: string): boolean;
      capture(workItemId: string, expectedRevision?: number): ItemExecution;
      within<Result>(scope: ItemExecution | undefined, action: () => Result): Result;
      link(reference: string, runId: string | null): void;
      origin(workItemId: string): { rootRunId: string } | null;
      runs(workItemId: string): { runId: string }[];
      resultScope(reference: string): ItemExecution | undefined;
    };
    outcomeFor(runId: string): RunOutcome | null | undefined;
    forRuns(chatId: string, runIds: string[]): OpenItem[];
    resume(
      chatId: string,
      account: string,
      run: { id: string; room: boolean; eligible?: (item: NudgeItem) => boolean },
    ): { action: 'nudge' | 'wake' | 'blocked'; item: NudgeItem } | null;
    nudgeTarget(
      runId: string,
    ): { id: string; title: string; status: string; nextAction?: string | null } | null;
  };
  ownWords: (rootRunId: string) => boolean;
  followThroughs: {
    onBlocked?: (sourceRunId: string) => void;
    close(sourceRunId: string, status: string): void;
    recordSlice(sourceRunId: string, cause: string): boolean;
    sliceCause(sourceRunId: string): 'deadline' | 'budget' | 'restart' | undefined;
    completionExpected(rootRunId: string): boolean;
    record(entry: {
      sourceRunId: string;
      chatId: string;
      rootRunId: string;
      account: string;
      scope: string;
      stopEpoch: number;
      reason: 'continue' | 'missing_outcome' | 'nudge';
    }): void;
    snapshot(sourceRunId: string):
      | {
          account: string;
          scope: string;
          stopEpoch: number;
          reason: 'continue' | 'missing_outcome' | 'nudge';
          status: string;
        }
      | undefined;
    settleObserved(sourceRunId: string): void;
    repairedBefore(rootRunId: string, sourceRunId: string): boolean;
  };
  helpers: {
    settle(chatId: string, status: string | undefined): unknown;
    waitingFor(chatId: string, rootRunId: string, receivingRunId?: string): boolean;
    ended(chatId: string): boolean;
  };
  deliverHelperResults: () => unknown;
  advanceFollowThroughs: () => Promise<unknown>;
  checkResultLinks: (chatId: string, run: RunRow) => Promise<unknown>;
  publicResearch: { get(chatId: string): unknown };
  transcript: (chatId: string) => Promise<{ entries?: PiEntry[] | null }>;
  deliverSchedule: (run: RunRow) => Promise<unknown>;
  originOf: (runId: string) => string | undefined;
  scheduleRuns: { forTask(chatId: string): Scheduled | null | undefined };
  scheduleEligible: (scheduled: Scheduled) => boolean;
  submit: Submit;
  isBusy: (chatId: string) => Promise<boolean>;
  policy: {
    carry(chatId: string, from: number, until: number): unknown;
    cards(chatId: string): ApprovalCard[];
  };
  execution: { approvals(chatId: string): ApprovalCard[] };
  interactions: { questionTexts(chatId: string): ApprovalCard[] };
  conversation: (chatId: string) => Promise<{ abort(context: PiContext): unknown }>;
  stopTree: (chatId: string) => Promise<unknown>;
  readonly closing: boolean;
  readonly continuations: {
    open(rootRunId: string): unknown;
    waitingFor?: (chatId: string, rootRunId: string) => boolean;
  };
  readonly conversationRequests: {
    advance(): Promise<void>;
    bindRun(chatId: string, run: RunRow, entries: PiEntry[]): unknown;
  };
  readonly contextFlush?: { afterRun(chatId: string): unknown } | null;
  readonly requestEnd?: {
    ended(chatId: string, run: RunRow, options?: { resultRecorded: boolean }): unknown;
  } | null;
  readonly doctor?: { runEnded(chatId: string): unknown } | null;
};
