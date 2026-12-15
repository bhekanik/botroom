export const MAX_CHILD_RUNS_PER_ROOT = 50;
export const DELEGATION_SAFETY_STOP = `Botroom stopped after ${MAX_CHILD_RUNS_PER_ROOT} helper and teammate runs in this conversation. That is a safety stop, not a limit on helpers or teammates. Send the next task on its own.`;
export const CHILD_RUNS_OF_ROOT = `((SELECT COUNT(*) FROM delegated_runs WHERE rootRunId=?) + (SELECT COUNT(*) FROM helper_runs WHERE rootRunId=?))`;

export type DelegatedAuthority = {
  tools: Record<string, unknown>;
  labels: unknown;
  authority?: string;
};
export type DelegatedRunStatus = 'running' | 'completed' | 'failed';
export type DelegatedResult = { status: 'completed' | 'failed'; reply: string };
export type DelegatedTask = {
  id: string;
  rootRunId: string;
  parentRunId: string;
  parentChatId: string;
  childChatId: string | null;
  targetBotId: string;
  requestId: string;
  authorityJson: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  mode: 'background';
  requester: string;
  scope: string;
  stopEpoch: number;
  goal: string;
  resultJson: string | null;
  continuationRunId: string | null;
  historyText: string | null;
  deliveryText: string | null;
};
export type TaskRequestScope = Pick<
  DelegatedTask,
  'parentChatId' | 'requester' | 'scope' | 'stopEpoch'
>;
export type TaskGuards = {
  current(row: DelegatedTask): boolean;
  parentCurrent(row: TaskRequestScope): boolean;
  deadline(row: DelegatedTask): number | null;
};

export class DelegationBackstopError extends Error {
  declare code: string;
  constructor() {
    super(
      `${DELEGATION_SAFETY_STOP} Tell the person this, then carry on alone. Do not message another teammate or start another helper in this request.`,
    );
    this.name = 'DelegationBackstopError';
    this.code = 'delegation_backstop';
  }
}
