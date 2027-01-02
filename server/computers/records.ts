import type { checkpointStates } from './checkpoint.machine.ts';
import type { JobStatus } from './lease.machine.ts';
import type { PhysicalState } from './physical.machine.ts';
import type { HomeClearCommand } from './home-clears.ts';

export type ComputerProfile = 'general' | 'protected' | 'public';
export type PageExpectation = { url: string; control: string | null; fields: string[] | null };
export type BrowseAction =
  | { type: 'browse'; op: 'open'; url: string; timeoutMs: number }
  | { type: 'browse'; op: 'read' | 'back'; timeoutMs: number }
  | { type: 'browse'; op: 'click'; target: string; expect?: PageExpectation; timeoutMs: number }
  | {
      type: 'browse';
      op: 'fill';
      target?: string;
      text?: string;
      fields?: Array<{ target: string; text: string }>;
      expect?: PageExpectation;
      timeoutMs: number;
    }
  | {
      type: 'browse';
      op: 'secret_fill';
      target: string;
      credential: string;
      secret?: string;
      host?: string;
      timeoutMs: number;
    }
  | { type: 'browse'; op: 'locate'; target: string; step: 'click' | 'fill'; timeoutMs: number };
export type ComputerAction =
  | { type: 'screenshot' }
  | { type: 'click'; x: number; y: number; button: 'left' | 'middle' | 'right' }
  | { type: 'type'; text: string }
  | { type: 'press'; keys: string[] }
  | { type: 'scroll'; direction: 'up' | 'down'; ticks: number }
  | { type: 'shell'; command: string; timeoutMs: number }
  | BrowseAction;
export type ComputerFault = {
  code?: string;
  message?: string;
  definitive?: boolean;
  reason?: unknown;
  largest?: unknown;
  denials?: unknown;
  crossings?: unknown;
};

export type Applied<Decision> = Extract<Decision, { disposition: 'applied' }>;
type CheckpointState = (typeof checkpointStates)[number];

export type SkippedHost = {
  hostId: string;
  name: string;
  reason: string;
  running?: number;
  maxRunning?: number;
};
export type Lease = {
  leaseId: string;
  jobId: string;
  rootId: string | null;
  generation: number;
  deadline: number;
};
export type LeaseGrant = {
  status: 'leased';
  computerId: string;
  providerId: string | null;
  checkpointId: string | null | undefined;
} & Lease & { reason?: undefined; detail?: undefined; largest?: undefined };
export type LeaseWait = {
  status: Exclude<JobStatus, 'leased'>;
  jobId: string;
  reason?: string | null;
  detail?: unknown;
  largest?: unknown;
  wake?: string;
};
export type PersonControl = { by: string; since: number; lastInput: number; note: string | null };
export type ControlView = { controller: string; revision: number };
export type ProxyTokens = { jobId: string; command: string; browser: string; expiresAt: number };
export type PendingAction = {
  id: string;
  type: ComputerAction['type'] | 'file_read' | 'file_write';
  generation: number;
};
export type SandboxRecord = { state: 'on' | 'refused'; message?: string };

export type ComputerRecord = {
  id: string;
  role: 'primary' | 'copy';
  state: PhysicalState;
  providerId: string | null;
  createOperation: string | undefined;
  generation: number;
  dirty: boolean;
  lease: Lease | null;
  hardDeadline: number;
  profile?: ComputerProfile;
  checkpointId?: string | null;
  botId?: string | null;
  hostId?: string | null;
  home?: string;
  providerState?: string | null;
  problem?: string | null;
  rootId?: string | null;
  jobId?: string;
  startedAt?: number;
  activeSince?: number | null;
  lastActivity?: number;
  persistent?: boolean;
  skipped?: SkippedHost[];
  sandbox?: SandboxRecord | null;
  sandboxAudited?: number | null;
  control?: PersonControl | null;
  controlRevision?: number;
  needsHuman?: {
    at: number;
    host: string | null;
    reason?: string | null;
    requested?: boolean;
  } | null;
  tokens?: ProxyTokens | null;
  actionPending?: PendingAction | null;
  identityMismatch?: boolean;
  orphan?: boolean;
  botDeleted?: boolean;
  egressRefreshPending?: boolean;
  unbilledMs?: number;
  billed?: number;
  labelComputer?: string;
  labelRole?: string;
};
export type LeasedComputer = ComputerRecord & {
  lease: Lease;
  jobId: string;
  startedAt: number;
  lastActivity: number;
};
export type CheckpointRecord = {
  id: string;
  operationId: string;
  sourceId: string;
  sourceProviderId: string | null;
  generation: number;
  state: CheckpointState;
  cloneSafe: boolean;
  approvalId: string;
  createdAt: number;
  name: string;
  botId?: string | null;
  profile?: ComputerProfile;
  providerId?: string;
  committedAt?: number;
  problem?: string | null;
};
export type JobRecord = {
  id: string;
  rootId: string | null;
  botId?: string | null;
  profile?: ComputerProfile;
  createdAt: number;
  status: JobStatus;
  deadline: number;
  reason?: string | null;
  persistent?: boolean;
  person?: boolean;
};
export type RootRecord = { usedMs: number; cancelled: boolean };
export type HomeDelete = { home: string; hostId: string; providerIds?: string[]; reason?: string };
export type ComputersState = {
  workspaceId: string;
  spentMs: number;
  computers: ComputerRecord[];
  checkpoints: CheckpointRecord[];
  jobs: Record<string, JobRecord>;
  roots: Record<string, RootRecord>;
  homeDeletes: HomeDelete[];
  homeClears: HomeClearCommand[];
};
