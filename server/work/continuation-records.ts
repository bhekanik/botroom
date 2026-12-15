import type { actionContinuationStatuses } from './action-continuations.machine.ts';
import type { nativeContinuationStatuses } from './native-continuations.machine.ts';
import type { Timestamp } from './units.ts';

export type NativeContinuationStatus = (typeof nativeContinuationStatuses)[number];
export type ActionContinuationStatus = (typeof actionContinuationStatuses)[number];
export type ActionContinuationKind = 'decision' | 'todo' | 'intent' | 'credential' | 'blocked';
export type NativeContinuationRow = {
  jobId: string;
  chatId: string;
  rootRunId: string;
  status: NativeContinuationStatus;
  content: string | null;
  deadline: Timestamp | null;
  toldIn: string | null;
};
export type ActionContinuationRow = {
  id: string;
  kind: ActionContinuationKind;
  referenceId: string;
  chatId: string;
  rootRunId: string;
  deadline: Timestamp;
  status: ActionContinuationStatus;
  content: string | null;
};
export type WatchedJob = {
  id: string;
  chatId: string;
  status: string;
  reason?: unknown;
  result?: unknown;
  requester?: string | null;
  dispatchedAt?: unknown;
  input: {
    kind?: unknown;
    engine?: unknown;
    workspaceId?: unknown;
    command?: string;
    preview?: unknown;
  };
};
export type JobReader = {
  job(id: string): WatchedJob | null | undefined;
  broughtOutsideContent?(job: WatchedJob | null | undefined): boolean;
};
export type ExternalOutcome =
  | { settled: false; result?: undefined }
  | { settled: boolean; result: Record<string, unknown> };
export type DeliveryWindow = { task: true; deadline: null } | { task: false; deadline: Timestamp };
export type ContinuationSubmit = (
  chatId: string,
  content: string,
  requestId: string,
  parent: { rootRunId: string; deadline?: Timestamp | null },
) => Promise<unknown>;
export type ContinuationsOptions = {
  itemExecutions?: import('./item-executions.ts').ItemExecutions;
  busy: (chatId: string) => boolean | Promise<boolean>;
  submit: ContinuationSubmit;
  describe?: (job: WatchedJob) => unknown;
  isTask?: (rootRunId: string, chatId: string) => boolean;
  isUnattended?: (rootRunId: string, chatId: string) => boolean;
};
