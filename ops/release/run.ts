import type { JourneysPlan } from './journeys.ts';

export type StepName =
  | 'source'
  | 'e2e-start'
  | 'checks'
  | 'stage'
  | 'suite'
  | 'replay'
  | 'rehearsal'
  | 'e2e'
  | 'activate'
  | 'smoke'
  | 'health'
  | 'conversation'
  | 'record';

export type RunState =
  | 'running'
  | 'waiting'
  | 'live'
  | 'verified'
  | 'held'
  | 'failed'
  | 'rolled-back'
  | 'unhealthy'
  | 'superseded'
  | 'cancelled';

export type RunEvent =
  | 'begin'
  | 'approve'
  | 'stopBefore'
  | 'wait'
  | 'hold'
  | 'fail'
  | 'rollBack'
  | 'healthFail'
  | 'goLive'
  | 'verify'
  | 'supersede'
  | 'cancel';

export interface StepMark {
  done?: boolean;
  at?: string;
}

export type StepDetail = Record<string, unknown>;

export type NotExecuted = { status: 'NOT EXECUTED'; reason: string };

export type ReferenceTaskCounts = {
  cards: number;
  messages: number;
  attentionMs: number | null;
  metTargets: boolean;
};

export type ReplayCaseRecord = {
  id: string;
  verdict: 'passed' | 'regressed' | 'needs-re-record' | 'not-recorded';
  quarantined: boolean;
  reason?: string;
};

export type ReplayRecord = {
  cases: ReplayCaseRecord[];
  blocking: string[];
  referenceTask?: ReferenceTaskCounts;
};

export type ConversationRecord = {
  status: string;
  reason?: string;
  seconds?: number;
  steps?: number;
  cleanup?: string[];
};

export type StageDetail = {
  id: string;
  digest: string;
  files: number;
  bytes: number;
  copied: number;
  sameLock: boolean;
  base: string;
  created: boolean;
};

export type RehearsalDetail = {
  base: string;
  verdict: 'pass' | 'hold';
  schemaChanged: boolean;
  reasons: string[];
  approvedBy?: string;
};

export type ActivateDetail = {
  started?: string;
  previous?: string;
  backup?: string;
  workersBefore?: string[];
  restartsAfterStart?: number;
  switched?: boolean;
  recovered?: boolean;
};

export interface RunSteps {
  source?: StepMark & { tree: string };
  'e2e-start'?: StepMark;
  checks?: StepMark;
  stage?: StepMark & StageDetail;
  suite?: StepMark;
  replay?: StepMark & { replay?: ReplayRecord };
  rehearsal?: StepMark & RehearsalDetail;
  e2e?: StepMark;
  activate?: StepMark & ActivateDetail;
  smoke?: StepMark;
  health?: StepMark;
  conversation?: StepMark & { conversation?: ConversationRecord };
  record?: StepMark;
}

export interface Run {
  sha: string;
  state: RunState;
  startedAt?: string;
  scope?: 'release' | 'verify';
  steps: RunSteps;
  message?: string;
  heldAt?: StepName;
  failedStep?: StepName;
  approved?: boolean;
  supersededBy?: string;
  heldMessage?: string;
  finishedAt?: string;
  waitingSince?: Partial<Record<StepName, string>>;
  rollback?: StepDetail;
  journeys?: JourneysPlan;
}

export interface TickResult {
  state: string;
  sha?: string;
  step?: StepName;
  message?: string;
}

export interface FetchOutage {
  since: string;
  toldAt: string | null;
  message: string;
}

export type Maybe<T> = T | Promise<T>;

export type HostSteps = Record<
  Exclude<StepName, 'replay' | 'rehearsal' | 'conversation'>,
  (run: Run) => Maybe<StepDetail>
> & {
  replay(run: Run): Maybe<{ replay: ReplayRecord }>;
  rehearsal(run: Run): Maybe<RehearsalDetail>;
  conversation(run: Run): Maybe<{ conversation?: ConversationRecord }>;
};

export type Host = HostSteps & {
  paused(): Maybe<boolean>;
  lock(): Promise<(() => Promise<void>) | null>;
  fetchMain(): Promise<string>;
  fetchOutage(): Maybe<FetchOutage | null>;
  saveFetchOutage(outage: FetchOutage | null): Maybe<void>;
  liveCommit(): Maybe<string | null>;
  liveDir(): Maybe<string>;
  loadRun(sha: string): Maybe<Run | null>;
  saveRun(run: Run, options?: { current?: boolean }): Maybe<void>;
  currentRun(): Maybe<Run | null>;
  approved(sha: string, rehearsal: string | null): Maybe<boolean>;
  requestCancel(sha: string): Maybe<void>;
  cancelRequested(sha: string): Maybe<boolean>;
  now(): string;
  notify(state: string, sha: string): Promise<number>;
  log(sha: string, line: string): void;
  changedPaths(from: string, to: string): Maybe<string[] | null>;
  freeBytes(): Maybe<number>;
  sweep(sha: string, stageId: string | null): Maybe<string[]>;
  rollback(run: Run): Maybe<StepDetail>;
};
