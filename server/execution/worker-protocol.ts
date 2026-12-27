import type { PageChunk } from '../pages/index.ts';
import type { JobInput } from './job-input.ts';
import type { ReportedResult, Timestamp } from './job-records.ts';
import type { NativeLeaseWitness } from '../../workers/protocol/native-lease.ts';

export type ReportedContainment = {
  checkedAt: number;
  reason: string;
  proxy?: unknown;
  contained?: unknown;
  form?: unknown;
};
type ReportedInventory = {
  capabilities?: unknown;
  platform?: unknown;
  installed?: unknown;
  localSkills?: unknown;
  containment?: ReportedContainment;
  boundary?: unknown;
  connectors?: unknown;
  t3Code?: unknown;
  codingHarnesses?: unknown;
  engines?: unknown;
  resources?: { freeMemory?: unknown; totalMemory?: unknown; cpuLoad?: unknown };
};
export type WorkerSocket = {
  readyState: number;
  inventoryReady?: boolean;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: string, listener: (data: { toString(): string }) => void): void;
  once?(event: 'close', listener: () => void): void;
};
export type WorkerMessage = PageChunk & {
  type?: unknown;
  version?: unknown;
  inventory?: ReportedInventory;
  jobId?: unknown;
  generation?: unknown;
  approvalId?: unknown;
  request?: unknown;
  fingerprint?: unknown;
  decision?: unknown;
  status?: unknown;
  result?: ReportedResult;
  sequence: number;
  eventType?: unknown;
  payload?: unknown;
  progress?: unknown;
  witness?: NativeLeaseWitness;
};
type WithoutModel<Input> = Input extends unknown ? Omit<Input, 'model'> : never;
export type DispatchedJob = WithoutModel<JobInput> & {
  id: string;
  botId: string;
  deadline: Timestamp;
  nativeLease?: NativeLeaseWitness;
  approvals?: true;
  fullAccess?: true;
  personalProfile?: boolean;
  writes?: boolean;
  sessionId?: string;
  model?: string;
};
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
  | { type: 'recheck_boundary' };

export const connectionEvent = (current: unknown, socket: unknown, event: string) =>
  (event === 'message' || event === 'close') && current === socket;
