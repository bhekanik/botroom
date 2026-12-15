import type { DatabaseSync } from 'node:sqlite';
import type { ComputerProvider } from './provider.ts';
import type { ComputerAction, ComputerProfile, ComputerRecord, LeasedComputer } from './records.ts';
import type { StillFrame } from './stills.ts';
import type { ActionLogClose, ActionLogOpen } from './action-log.ts';

export type LeaseOperation = 'acquire' | 'action' | 'read_file' | 'place_file';
export type RunningComputer = { jobId: string | null; unbilledMs: number; remainingMs: number };
export type UsageChunk = {
  id: string;
  computerId: string;
  jobId: string | null;
  rootId: string | null;
  ms: number;
};
export type CheckpointContext = {
  computerId: string;
  providerId: string | null;
  jobId: string | undefined;
  generation: number;
  template: boolean;
  dirty: boolean;
};
export type CheckpointApproval = {
  cloneSafe?: unknown;
  identityFree?: unknown;
  quiescent?: unknown;
  sensitive?: unknown;
};
export type HomeDeletionEvent = {
  hostId: string;
  home?: string;
  state: string;
  computers?: number;
  reason?: string;
};
export type SandboxRefusedEvent = {
  botId: string | null;
  hostId: string | null;
  jobId: string;
  message: string;
};
export type ImageRecreatedEvent = { botId: string | null; hostId: string | null; jobId: string };
export type ActedEvent = {
  computerId: string;
  botId: string | null;
  jobId: string;
  action: ComputerAction;
  ok: boolean;
  frame: StillFrame | null;
  screen: StillFrame | null | undefined;
  person?: string;
};
export type ControlEvent = {
  change: 'takeover' | 'handed_back' | 'timed_out' | 'lease_ended';
  computerId: string;
  botId: string | null;
  hostId: string | null;
  jobId: string | null;
  by: string;
  note?: string | null;
  reason?: string;
  durationMs?: number;
};
type EgressScope = { botId: string | null | undefined; account: string };
export type ComputerConfig = {
  enabled?: boolean;
  apiKey?: string;
  template?: string;
  budgetMinutes?: number;
  leaseMs?: number;
  idleMs?: number;
  maxRetainedCopies?: number;
  concurrency?: number;
  templateApprovalId?: string;
  allowedBots?: string[];
};
export type AcquirePolicy = {
  rootId?: string | null;
  deadline?: number | null;
  botId?: string | null;
  profile?: ComputerProfile;
  recover?: boolean;
  person?: boolean;
};
export type ComputerManagerOptions = {
  db: DatabaseSync;
  provider: ComputerProvider;
  config?: ComputerConfig;
  now?: () => number;
  tickMs?: number;
  approveCheckpoint?: (
    approvalId: string,
    context: CheckpointContext,
  ) => Promise<CheckpointApproval | false | null | undefined>;
  authorize?: (jobId: string, operation: LeaseOperation) => void;
  onUsage?: (usage: UsageChunk) => boolean | void;
  onHomeDeletion?: (event: HomeDeletionEvent) => void;
  admit?: (request: {
    jobId: string;
    durationMs: number;
    running: RunningComputer[];
  }) => string | null;
  usage?: (request: {
    jobId: string | null;
    running: RunningComputer[];
  }) => { usedMs: number; reservedMs: number } | null;
  accountOf?: (jobId: string) => string;
  egressFor?: (scope: EgressScope) => string[];
  egressGrants?: (scope: EgressScope) => Record<string, unknown> | null | undefined;
  doorHostsFor?: (lease: { leaseId: string; jobId: string }) => string[] | null | undefined;
  privateRangeFor?: (botId: string) => { cidr: string; expiresAt: number } | null | undefined;
  awaiting?: (jobId: string) => boolean;
  inUse?: (jobId: string) => boolean;
  onSandboxRefused?: (event: SandboxRefusedEvent) => void;
  onImageRecreated?: (event: ImageRecreatedEvent) => void;
  onHomeReady?: (computer: ComputerRecord, fresh: boolean) => void;
  onLease?: (computer: LeasedComputer, jobId: string) => void;
  onHomeCleared?: (homes: string[]) => void;
  onActed?: (event: ActedEvent) => void;
  onActionOpen?: (event: ActionLogOpen) => number | null;
  onActionClose?: (id: number, end: ActionLogClose) => void;
  onControl?: (event: ControlEvent) => void;
};
