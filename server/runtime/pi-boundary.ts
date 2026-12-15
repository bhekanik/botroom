import type { Context } from '@earendil-works/chord';
import type { createBotAdmin } from '../bots/index.ts';
import type {
  PiEntry,
  PiViewState,
  createAdmission,
  createChatTreeRemoval,
  createChats,
  createConversationClear,
  createInputEvidence,
  createPromptInput,
  createRecovery,
  createRetry,
  createStop,
  createTranscripts,
  findSummaryEntry,
} from '../conversation/index.ts';
import type { Doctor } from '../doctor/index.ts';
import type { createScheduleRunner, workTools } from '../work/index.ts';

import type { Models } from '@earendil-works/pi-ai';
import type {
  CompactionTask,
  GenerationTask,
  HookRegistration,
  Tx,
} from '@earendil-works/pi-durable';
import type { createBeforeCompact } from '../conversation/index.ts';
import type { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';

export type SqliteStorage = Awaited<ReturnType<typeof openNodeSqliteStorage>>;
type Deps<Factory extends (deps: never) => unknown> = Parameters<Factory>[0];
type DoctorOptions = ConstructorParameters<typeof Doctor>[1];
type WorkToolDeps = Deps<typeof workTools>['deps'];

export type PiSubmission = { entry?: number; status?: string };
type OwnStorage = {
  submissionByRequest(
    chatId: string,
    requestId: string,
    context: Context,
  ): Promise<PiSubmission | undefined>;
  entry(
    chatId: string,
    entryId: number | string,
    context: Context,
  ): Promise<{ entry?: PiEntry } | undefined>;
};
export type PiStorage = OwnStorage &
  Deps<typeof createBotAdmin>['piStorage'] &
  Deps<typeof createChats>['piStorage'] &
  Deps<typeof createConversationClear>['piStorage'] &
  Deps<typeof createChatTreeRemoval>['piStorage'] &
  Deps<typeof createInputEvidence>['piStorage'] &
  Deps<typeof createAdmission>['piStorage'] &
  Deps<typeof createRetry>['piStorage'] &
  Deps<typeof createPromptInput>['piStorage'] &
  Deps<typeof createRecovery>['piStorage'] &
  Deps<typeof createScheduleRunner>['piStorage'] &
  WorkToolDeps['piStorage'] &
  DoctorOptions['piStorage'];

export type PiEntryPage = { items: PiEntry[]; next?: unknown };
type EntryQuery = Parameters<Parameters<typeof findSummaryEntry>[0]>[0];
type OwnEntryQuery = {
  order: 'ascending' | 'descending';
  minEntryId?: string | number;
  maxEntryId?: string | number;
};
type OwnConversation = {
  id: string;
  entries(
    query: EntryQuery | OwnEntryQuery,
    limit: number,
    cursor: unknown,
    context: Context,
  ): Promise<PiEntryPage>;
  compact(instructions: string | undefined, context: Context): Promise<unknown>;
  viewState(context: Context): Promise<PiViewState>;
  abort(context: Context): Promise<unknown>;
  waitForIdle(context: Context): Promise<void>;
  commit<Result>(change: (tx: Tx) => Result | Promise<Result>, context: Context): Promise<Result>;
};
type ConversationOf<Factory extends (deps: never) => unknown> =
  Deps<Factory> extends { conversation: (chatId: string) => infer Opened }
    ? Awaited<Opened>
    : never;
export type PiConversation = OwnConversation &
  ConversationOf<typeof createAdmission> &
  ConversationOf<typeof createStop> &
  ConversationOf<typeof createTranscripts> &
  ConversationOf<typeof createScheduleRunner>;
type InFlight = { conversationId: string | number; type?: string };
export type PiHarnessTx = {
  scanEntries(
    query: { conversationId: string; order: 'descending' },
    limit: number,
  ): Promise<PiEntryPage>;
};
type OwnHarness = {
  inspect(context: Context): Promise<{ tasks: { record: InFlight }[]; submissions: InFlight[] }>;
  conversation(chatId: string, context: Context): Promise<PiConversation | undefined>;
  waitForTask(task: unknown, context: Context): Promise<unknown>;
  commit<Result>(change: (tx: PiHarnessTx) => Promise<Result>, context: Context): Promise<Result>;
  close(context: Context): Promise<void>;
};
export type PiModels = Models;
type BeforeRequest = ReturnType<typeof createPromptInput>['preparePrivateContext'];
type BeforeCompact = ReturnType<typeof createBeforeCompact>;
export type PiHook = {
  (task: typeof GenerationTask, handlers: { beforeRequest: BeforeRequest }): HookRegistration;
  (
    task: typeof CompactionTask,
    handlers: {
      beforeCompact: (
        request: Parameters<BeforeCompact>[0],
        api: Parameters<BeforeCompact>[1],
        context: Context,
      ) => ReturnType<BeforeCompact> | Awaited<ReturnType<BeforeCompact>>;
    },
  ): HookRegistration;
};
export type PiHarness = OwnHarness &
  Deps<typeof createChats>['harness'] &
  Deps<typeof createAdmission>['harness'] &
  Deps<typeof createRecovery>['harness'] &
  Deps<typeof createScheduleRunner>['harness'];
