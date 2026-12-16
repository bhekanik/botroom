import type { WorkItemEvent } from './work-items.machine.ts';
import {
  workItemStatuses,
  workItemActiveStatuses,
  workItemOutcomes,
} from './work-items.machine.ts';
import type { Confidentiality } from '../trust/index.ts';
import type { Clock, TaskKey, Timestamp } from './units.ts';

export const WORK_STATUSES = Object.freeze([...workItemStatuses]);
export const WORK_ACTIVE = Object.freeze([...workItemActiveStatuses]);
export const WORK_AUTHORITIES = Object.freeze(['read', 'draft', 'act', 'ask', 'handoff'] as const);
export const WORK_OUTCOMES = Object.freeze([...workItemOutcomes]);
export const WORK_LIMITS = Object.freeze({
  title: 120,
  kind: 40,
  doneWhen: 500,
  nextAction: 500,
  waitingOn: 200,
  evidence: 2000,
  dedupeKey: 120,
  items: 50,
  promptItems: 12,
  promptChars: 5000,
});
export const IN_PROGRESS_HERE_SQL =
  "chatId=? AND status='open' AND lastRunId IS NOT NULL AND (nextActionAt IS NULL OR nextActionAt<=?)";
export type DueEvent = Extract<WorkItemEvent, { type: 'clearDue' | 'deferWake' }>;
export type WorkStatus = (typeof workItemStatuses)[number];
export type ActiveWorkStatus = (typeof workItemActiveStatuses)[number];
export type WorkAuthority = (typeof WORK_AUTHORITIES)[number];
export type WorkOutcome = (typeof workItemOutcomes)[number];
export type WorkItemRow = {
  id: string;
  botId: string;
  account: string;
  chatId: string | null;
  title: string;
  kind: string;
  status: WorkStatus;
  doneWhen: string;
  nextAction: string | null;
  nextActionAt: Timestamp | null;
  waitingOn: string | null;
  authority: WorkAuthority;
  priority: number;
  evidence: string | null;
  dedupeKey: string | null;
  revision: number;
  source: string;
  created: Timestamp;
  updated: Timestamp;
  closed: Timestamp | null;
  lastRunId: string | null;
  lastOutcome: string | null;
  editedAt?: Timestamp | null;
};
export type WorkItem = Omit<WorkItemRow, 'dedupeKey' | 'editedAt'> & {
  pauseProblem?: string | null;
};
export type RunOutcomeRow = {
  runId: string;
  chatId: string;
  botId: string;
  account: string;
  outcome: WorkOutcome;
  reason: string | null;
  nextAction: string | null;
  waitingOn: string | null;
  wakeAt: Timestamp | null;
  evidence: string | null;
  workItemId: string | null;
  created: Timestamp;
};
export type WorkScope = { botId: string; account: string };
export type WorkMeta = {
  taskId?: TaskKey;
  chatId?: string;
  account?: string;
  runId?: string;
  stopEpoch?: number;
  source?: string;
  runStartedAt?: number;
  tainted?: boolean;
  taintConfidentiality?: Confidentiality;
  unattended?: boolean;
};
export type ScopeOf = (chatId: string, account: string) => WorkScope | null;
export type WorkItemsOptions = {
  scopeOf: ScopeOf;
  assertCurrent: (meta: WorkMeta) => void;
  outcomeScopeOf?: ScopeOf;
  assertOutcomeCurrent?: (meta: WorkMeta) => void;
  now?: Clock;
  onItemClosed?: ((id: string) => void) | null;
  onStalled?: ((item: WorkItem, chatId: string) => void) | null;
};
export type ActionRow = { taskId: string; fingerprint: string; result: string };
export type WorkOpenArgs = Partial<
  Record<
    | 'title'
    | 'doneWhen'
    | 'kind'
    | 'nextAction'
    | 'nextActionAt'
    | 'waitingOn'
    | 'authority'
    | 'priority'
    | 'dedupeKey',
    unknown
  >
>;
export type WorkUpdateArgs = { id: string; expectedRevision: number } & Partial<
  Record<
    | 'title'
    | 'kind'
    | 'status'
    | 'doneWhen'
    | 'nextAction'
    | 'nextActionAt'
    | 'waitingOn'
    | 'authority'
    | 'priority'
    | 'evidence',
    unknown
  >
>;
export type WorkCloseArgs = {
  id: string;
  expectedRevision: number;
  status: 'done' | 'cancelled';
  evidence?: unknown;
  pick?: unknown;
};
export type RunOutcomeArgs = { workItemId?: string } & Partial<
  Record<'outcome' | 'reason' | 'nextAction' | 'waitingOn' | 'wakeAt' | 'evidence', unknown>
>;
