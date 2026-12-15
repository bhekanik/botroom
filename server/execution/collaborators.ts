import type { ApprovalPayload } from './approval-states.ts';
import type { Job, Timestamp } from './job-records.ts';
import type { WorkerSocket } from './worker-protocol.ts';

export type NativeReview = {
  decision: string;
  reason: string;
  checkError?: unknown;
  flagged?: unknown[];
  command?: string | null;
  ruleId?: string | null;
  capabilityId?: string;
};
export type JobAuthorization = {
  decision: string;
  reason?: string | null;
  code?: string;
  reasonCode?: string;
  cardStatus?: string;
  cardId?: string;
  deadline?: Timestamp;
};
export type JobPolicy = {
  store: { chat(chatId: string): { botId: string; lineage: string[] } };
  revision?: number;
  authorizeJob(job: Job): JobAuthorization;
  invalidateComputer(workerId: string): void;
  owns?: (account: string, botId: string) => boolean;
  decideNativeAction(
    payload: ApprovalPayload,
    principals: string[],
    level: string,
    options: { botId: string; job: Job; checkOnly: boolean },
  ): NativeReview | null | undefined;
  capabilitiesFor(account: string, botId: string): { lastUsedAt?: unknown }[];
  recordCrossing(
    job: Job,
    crossing: unknown,
    trust: { capabilityId: string; reason: string },
  ): string | null | undefined;
  recordDwell?: (key: string, dwellMs: unknown) => void;
  consumeJobCard(jobId: string): void;
  cancelJob(jobId: string): void;
};
export type TodoAuthority = (
  operationId: string,
  context: { botId: string; chatId: string },
) =>
  | { decision: 'allow'; deadline: Timestamp; principals: string[] }
  | { decision: 'deny'; reason: string }
  | null
  | undefined;
export type ComputerRpc = {
  reply(workerId: string, socket: WorkerSocket, message: unknown): void;
  closed(workerId: string, socket: WorkerSocket): void;
};
