import type { LocalDay } from './next-occurrence.ts';
import type { ChangeStatus, OccurrenceStatus, ProposalStatus } from './schedule-lifecycle.ts';
import type { ArrivalWatchSpec, ScheduleSpec } from './schedule-spec.ts';
import type { Timestamp } from '../units.ts';

export type ScheduleRow = {
  id: string;
  botId: string;
  chatId: string;
  prompt: string;
  spec: string;
  nextDue: Timestamp | null;
  enabled: number;
  lastDay: LocalDay;
};
export type Schedule = Omit<ScheduleRow, 'spec'> & { spec: ScheduleSpec; revision: number };
export type ScheduleState = { prompt: string; spec: ScheduleSpec; enabled: boolean };
export type ScheduleStateInput = { prompt: unknown; spec: unknown; enabled: boolean };
export type SchedulePatch = Partial<
  Pick<ScheduleRow, 'prompt' | 'spec' | 'enabled' | 'nextDue' | 'lastDay'>
>;
export type ProposalRow = {
  id: string;
  chatId: string;
  prompt: string;
  spec: string;
  status: ProposalStatus;
  proposedAt?: Timestamp | null;
};
export type ScheduleProposal = Omit<ProposalRow, 'spec'> & { spec: ScheduleSpec };
export type OccurrenceRow = {
  id: string;
  scheduleId: string;
  due: Timestamp;
  status: OccurrenceStatus;
  error: string | null;
};
export type DueOccurrence = OccurrenceRow & { chatId: string; prompt: string };
export type ScheduleLocation = {
  id: string;
  botId: string;
  chatId: string;
  type: string;
  deleted: 0 | 1;
};
export type ChangeAction = 'pause' | 'resume' | 'edit' | 'delete';
export type ChangeRequest =
  | { scheduleId?: unknown; action: ChangeAction; prompt?: unknown; spec?: unknown }
  | null
  | undefined;
export type PreparedChange = {
  scheduleId: string;
  botId: string;
  chatId: string;
  action: ChangeAction;
  revision: number;
  before: ScheduleState;
  after: ScheduleState | null;
};
export type StoredChange = Omit<PreparedChange, 'chatId' | 'botId'>;
export type ChangeRow = {
  id: string;
  chatId: string;
  requestKey: string;
  fingerprint: string;
  botId: string;
  account: string;
  changes: string;
  note: string | null;
  status: ChangeStatus;
  created: Timestamp;
  decided: Timestamp | null;
};
export type ChangeCard = Pick<
  ChangeRow,
  'id' | 'chatId' | 'botId' | 'account' | 'note' | 'status' | 'created' | 'decided'
> & {
  changes: (StoredChange & { description: { before: string | null; after: string | null } })[];
};
export type ArrivalWatchCheck = (
  chatId: string,
  spec: ArrivalWatchSpec,
  account: string | null | undefined,
  scheduleId?: string,
) => unknown;
export type ScheduleSubmit = (
  chatId: string,
  prompt: string,
  requestId: string,
  requester: string,
  options: { scheduleId: string },
) => unknown;
export type CreateOptions = {
  reviewed?: boolean;
  account?: string | null;
  arrivalProposal?: boolean;
  workReadOnlyWatch?: boolean;
};
