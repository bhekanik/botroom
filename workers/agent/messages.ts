import type { Engine, NativeApprovalRequest, NativeJob, NativeProbe } from '../native.ts';
import type { PageBundleManifest } from '../page-bundle.ts';
import type { ComputerFileInputEnvelope } from '../computer-file-input.ts';
import type { JournalStatus } from '../journal.ts';
import type { FileAction } from './config.ts';
import type { LocalSkills } from '../protocol/skill-inventory.ts';
import type { EngineProgress, NativeLeaseWitness } from '../protocol/native-lease.ts';
import type { CodingHarnessesInventory, T3CodeInventory } from '../protocol/coding-harnesses.ts';

export type Timestamp = number;
export type TerminalStatus = 'completed' | 'failed' | 'cancelled' | 'needs_review';
export const TERMINAL: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'needs_review',
] satisfies TerminalStatus[]);

export type FileEntry = {
  name: string;
  type: 'symlink' | 'directory' | 'file' | 'other';
  bytes: number;
  modifiedAt: Timestamp;
};
export type JobResult = {
  exitCode?: number | null;
  signal?: string | null;
  reason?: string | null;
  error?: string | null;
  output?: string;
  truncated?: boolean;
  failed?: boolean;
  name?: string;
  bytes?: number;
  encoding?: 'base64';
  data?: string;
  entries?: FileEntry[];
  bundle?: PageBundleManifest;
  engine?: Engine;
  sessionId?: string;
  permissionDenials?: number;
  usage?: unknown;
  model?: unknown;
  eventsTruncated?: boolean;
};

type JobCommon = {
  id: string;
  deadline: Timestamp;
  nativeLease?: NativeLeaseWitness;
  botId?: unknown;
  workspaceId?: unknown;
  cwd?: unknown;
  approvals?: unknown;
  fullAccess?: unknown;
  personalProfile?: unknown;
};
export type FileJob = JobCommon & {
  kind: 'file';
  action: FileAction;
  path?: unknown;
  data?: unknown;
};
export type ShellJob = JobCommon & { kind: 'shell'; command?: unknown; timeoutMs: number };
export type PageJob = JobCommon & { kind: 'page'; path?: unknown };
export type ConnectorJob = JobCommon & {
  kind: 'connector';
  cli?: unknown;
  operation: string;
  account?: unknown;
  params?: unknown;
  preview?: unknown;
};
type TabsJob = JobCommon & { kind: 'browser_tabs'; hosts?: unknown; browser?: unknown };
export type T3CodeJob = JobCommon & {
  kind: 't3_code';
  action?: unknown;
  project?: unknown;
  threadId?: unknown;
  prompt?: unknown;
  provider?: unknown;
  model?: unknown;
  options?: unknown;
  worktree?: unknown;
  branch?: unknown;
  title?: unknown;
  generateTitle?: unknown;
  messages?: unknown;
  limit?: unknown;
};
type CommandJob = JobCommon & { kind: 'command'; command?: unknown; args?: unknown };
export type AgentJob = JobCommon &
  NativeJob & { kind: 'agent'; engine: Engine; workspaceId: string };
export type DispatchedJob =
  | FileJob
  | ShellJob
  | PageJob
  | ConnectorJob
  | TabsJob
  | T3CodeJob
  | CommandJob
  | AgentJob;

export type CoordinatorMessage =
  | { type: 'lease_grant'; witness: NativeLeaseWitness }
  | { type: 'execute'; generation: number; job: DispatchedJob }
  | { type: 'cancel'; jobId: string; generation: number }
  | { type: 'ack'; jobId: string; generation: number }
  | {
      type: 'approval_decision';
      jobId: string;
      generation: number;
      approvalId: string;
      fingerprint: string;
      decision: 'allow' | 'deny';
    }
  | {
      type: 'computer';
      id: string;
      op: string;
      timeoutMs: number;
      args: Record<string, unknown>;
      input?: { bytes: number; hash: string; chunks: number };
    }
  | { type: 'computer_file_chunk'; id: string; index: number; data: string }
  | { type: 'recheck_boundary' };
type CoordinatorMember = CoordinatorMessage extends infer Message
  ? Message extends unknown
    ? keyof Message
    : never
  : never;
export type ReceivedMessage = {
  [
    Member in Exclude<CoordinatorMember, 'generation' | 'decision' | 'job' | 'args' | 'input'>
  ]?: unknown;
} & {
  generation: number;
  decision: 'allow' | 'deny';
  job?: DispatchedJob | null;
  args?: Record<string, unknown>;
  input?: ComputerFileInputEnvelope | null;
};

export type ReportedContainment = {
  contained: boolean;
  proxy: boolean;
  checkedAt: Timestamp;
  form?: 'no_network' | 'guard';
  reason?: string;
};
export type ReportedBoundary = {
  directSocket: 'open' | 'blocked' | 'unknown';
  checkedAt: Timestamp;
};
export type WorkerInventory = {
  localSkills?: LocalSkills;
  capabilities: string[];
  workspaces: { id: string; name: string }[];
  installed: string[];
  containment?: ReportedContainment;
  boundary?: ReportedBoundary;
  resources: { freeMemory: number; totalMemory: number; cpuLoad: number };
  slots: number;
  occupiedSlots: number;
  platform: NodeJS.Platform;
  profile: 'trusted-host';
  engines: Record<string, NativeProbe>;
  connectors: Record<string, { accounts: string[] }>;
  t3Code?: T3CodeInventory;
  codingHarnesses?: CodingHarnessesInventory;
  journal: JournalStatus;
};
export type AdvertiseMessage = {
  type: 'hello' | 'heartbeat';
  version: 1;
  inventory: WorkerInventory;
};
type ReceiptMessage = {
  type: 'receipt';
  jobId: string;
  generation: number;
  status: string;
  result: unknown;
};
type CompleteMessage = {
  type: 'complete';
  jobId: string;
  generation: number;
  status: string;
  result: unknown;
};
export type EventMessage = {
  type: 'event';
  jobId: string;
  generation: number;
  sequence: number;
  eventType: string;
  payload: unknown;
};
type ApprovalRequestMessage = {
  type: 'approval_request';
  jobId: string;
  generation: number;
  approvalId: string;
  fingerprint: string;
  request: NativeApprovalRequest;
};
type ApprovalAckMessage = {
  type: 'approval_ack';
  jobId: string;
  generation: number;
  approvalId: string;
  fingerprint: string;
  decision: 'allow' | 'deny';
};
type PageChunkMessage = {
  type: 'page_chunk';
  jobId: string;
  generation: number;
  index: number;
  data: string;
};
type ComputerFailure = {
  error: string;
  definitive?: boolean;
  reason?: string;
  largest?: unknown[];
  denials?: unknown[];
  crossings?: unknown[];
};
export type ComputerReply =
  | {
      type: 'computer_result';
      id: string;
      ok: true;
      result: unknown;
      denials?: undefined;
      crossings?: undefined;
    }
  | ({ type: 'computer_result'; id: string; ok: false; result?: undefined } & ComputerFailure);
type ComputerChunkedReply = {
  type: 'computer_result';
  id: string;
  ok: boolean;
  chunks: number;
} & Partial<Omit<ComputerFailure, 'denials' | 'crossings'>>;
type ComputerChunkMessage = { type: 'computer_chunk'; id: string; index: number; data: string };
export type WorkerMessage =
  | { type: 'native_progress'; jobId: string; generation: number; progress: EngineProgress }
  | { type: 'lease_ack'; jobId: string; generation: number; witness: NativeLeaseWitness }
  | AdvertiseMessage
  | ReceiptMessage
  | CompleteMessage
  | EventMessage
  | ApprovalRequestMessage
  | ApprovalAckMessage
  | PageChunkMessage
  | ComputerReply
  | ComputerChunkedReply
  | ComputerChunkMessage;
