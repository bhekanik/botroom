import type { DatabaseSync } from 'node:sqlite';
import type { RunRow } from '../store/index.ts';
import type { CREATE_KINDS } from '../../workers/protocol/connector-creates.ts';
import type {
  ConnectorCli,
  ConnectorProblem,
  WriteParams,
  WritePreview,
} from './connector-registry.ts';
import type { SIGN_IN_FAILURE_OUTCOMES } from './connector-sign-in-state.ts';

export type CreateOperation = keyof typeof CREATE_KINDS;

export type ConnectorPrivacy = {
  botOwner(botId: string): unknown;
  rootOf(chatId: string): unknown;
  isGroupChat(chatId: unknown): boolean;
  chatAudience(chatId: string): Set<string>;
};
export type ConnectorRefusal = {
  status: 'not_available';
  code: 'not_your_bot' | 'group_chat' | 'shared_chat';
  message: string;
};
export type ConnectorChat = { id: string; lineage?: string[] | null };
export type ConnectorNotice = {
  status: string;
  code?: string;
  message?: string;
  fix?: string;
  link?: string;
  notice?: string;
  route?: string;
  jobId?: string;
  computer?: string;
  accounts?: string[];
};
export type ConnectorWorker = {
  id: string;
  name: string;
  account: string;
  revoked?: unknown;
  botIds: string[];
  online?: boolean;
  access?: string;
  capabilities?: string[] | null;
  inventory?: { connectors?: Record<string, { accounts?: string[] }> } | null;
};
export type ConnectorRoute = {
  cli: ConnectorCli;
  workerId: string;
  computer: string;
  account: string;
};
export type RouteResolution =
  | { route: ConnectorRoute; problem?: undefined; choose?: undefined }
  | { problem: ConnectorProblem & { computer?: string }; route?: undefined; choose?: undefined }
  | { choose: string[]; route?: undefined; problem?: undefined };
export type RouteRequest = {
  operation: string;
  account: string;
  principals: string[];
  email?: string | null;
  preferred?: (string | null)[];
};
export type ConnectorParams = Partial<WriteParams> & {
  query?: string;
  limit?: number;
  calendar?: string;
  spreadsheet?: string;
  range?: string;
  from?: string;
  to?: string;
  fileId?: string;
};
export type ConnectorRunResult = {
  output?: string;
  error?: string;
  exitCode?: number | null;
  reason?: string | null;
  signal?: string | null;
  truncated?: boolean;
};
export type JobPreview = Pick<WritePreview, 'summary' | 'done' | 'route'> & Partial<WritePreview>;
export type ConnectorJobInput = {
  kind: 'connector';
  workerId: string;
  cli: ConnectorCli;
  operation: string;
  account: string;
  params: ConnectorParams;
  preview?: JobPreview;
};
export type ConnectorJob = {
  id: string;
  status: string;
  input: ConnectorJobInput;
  result?: ConnectorRunResult | null;
  requestKey?: string | null;
  requester: string;
  botId: string;
  chatId: string;
  workerId?: string | null;
  reason?: string | null;
};
export type ExecutionJob = Omit<ConnectorJob, 'input'> & { input: { kind: string } };
export type WriteJob = ConnectorJob & { input: { preview: JobPreview } };
export type RequestTrust = {
  unattended?: boolean;
  workItem?: string | null;
  [label: string]: unknown;
};
export type JobContext = RequestTrust & {
  botId: string;
  chatId: string;
  requestId: string;
  deadline: number;
  account: string;
  authorizingBotIds?: string[];
};
export type AccessRecord = {
  event: string;
  workerId: string;
  workerName: string;
  botId: string;
  chatId: string;
  jobId: string;
  command: string;
  decision: string;
  reason: string;
  exitCode: number | null;
};
export type ConnectorExecution = {
  job(jobId: string): ExecutionJob | null | undefined;
  workers(): ConnectorWorker[];
  submit(input: ConnectorJobInput, context: JobContext): ExecutionJob;
  wait(jobId: string, ms: number): Promise<ExecutionJob | null | undefined>;
  cancel(jobId: string): unknown;
  forgetSystemJobs(): void;
  trustOfRoot?: (rootRunId: string | undefined) => RequestTrust | null | undefined;
  access?: {
    record(entry: AccessRecord): unknown;
    name?: (workerId: string) => string | null | undefined;
  } | null;
};
export type ConnectorPolicy = { jobReview(jobId: string): string | null | undefined };
export type ConnectorStore = { db: DatabaseSync; run(chatId: string): RunRow | undefined };
export type ConnectorLibrary = {
  addLink(link: {
    account: string;
    botId: string;
    chatId: string;
    entryId: string;
    url: string;
    name: string | undefined;
    source: string;
    explicit: boolean;
  }): { id?: string | null };
  remove(link: { account: string; id: string }): unknown;
};
export type WriteContinuations = {
  watch(job: ConnectorJob, run: RunRow): unknown;
  defer(job: ConnectorJob): unknown;
};
export type ConnectorsOptions = {
  execution: ConnectorExecution;
  privacy: ConnectorPrivacy;
  policy?: ConnectorPolicy | null;
  store?: ConnectorStore | null;
  emailOf?: (account: string) => string | null | undefined;
  waitMs?: number;
  library?: ConnectorLibrary | null;
};
export type ConnectorArgs = { account?: unknown };
export type CallContext = { chat: ConnectorChat; bot: { id: string }; account: string };
export type ResolvedCall = {
  params: ConnectorParams;
  operation: string;
  principals: string[];
  cli: ConnectorCli;
  workerId: string;
  computer: string;
  googleAccount: string;
  route: string;
};
export type ProblemRoute = Pick<ResolvedCall, 'cli' | 'computer' | 'googleAccount' | 'route'> & {
  operation?: string;
};
export type StoredCheck = { code: string; checked: number };
export type SignInOutcome = keyof typeof SIGN_IN_FAILURE_OUTCOMES;
export type ResultHead = {
  status: string;
  operation: string;
  route: string;
  computer: string;
  cli: string;
  account: string;
  range?: string;
  truncated?: boolean;
};
export type ReadOperation = 'drive_search' | 'calendar_read' | 'sheet_read';
export type ReadEvent = {
  operation: ReadOperation;
  route: ResolvedCall;
  chat: ConnectorChat;
  account: string;
  run: RunRow | undefined;
  problem?: ConnectorNotice;
  watch?: boolean;
};
export type CreatedItemRow = {
  id: string;
  tool: CreateOperation;
  googleAccount: string;
  itemRef: string;
  libraryId: string | null;
};
