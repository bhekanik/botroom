export type Edge = { readonly from: readonly string[]; readonly to: readonly string[] };
export type JobEdge = Edge & { readonly unassigned: boolean; readonly unsettled?: boolean };
type EdgeTable<AnEdge extends Edge> = Readonly<Record<string, AnEdge | undefined>>;
type StatusSet<Status extends string> = ReadonlySet<Status> & { has(value: unknown): boolean };
export type TerminalStatus = 'completed' | 'failed' | 'cancelled' | 'needs_review';
export type JobEdgeName = keyof typeof JOB_EDGES;
export type JobStatus = (typeof JOB_EDGES)[JobEdgeName]['from' | 'to'][number];

export const terminal: StatusSet<TerminalStatus> = new Set<TerminalStatus>([
  'completed',
  'failed',
  'cancelled',
  'needs_review',
]);
export const CANCEL_PENDING = 'Awaiting worker cancellation acknowledgement.';
export const JOB_STATES: JobStatus[] = [
  'queued',
  'waiting_worker',
  'waiting_resource',
  'waiting_dependency',
  'running',
  'waiting_approval',
  'cancelling',
  ...terminal,
];
const UNASSIGNED_STATES = [
  'queued',
  'waiting_worker',
  'waiting_resource',
  'waiting_dependency',
  'waiting_approval',
] as const;
const ASSIGNED_STATES = ['running', 'waiting_approval', 'cancelling'] as const;
const LIVE_STATES = Object.freeze([...new Set([...UNASSIGNED_STATES, ...ASSIGNED_STATES])]);
const edge = <const From extends readonly string[], const To extends readonly string[]>(
  from: From,
  to: To,
  unassigned = false,
) => Object.freeze({ from: Object.freeze(from), to: Object.freeze(to), unassigned });
const unsettledEdge = <const To extends readonly string[]>(to: To) =>
  Object.freeze({ ...edge(LIVE_STATES, to), unsettled: true });
export const JOB_EDGES = Object.freeze({
  place: edge(UNASSIGNED_STATES, ['running'], true),
  policy_wait: edge(UNASSIGNED_STATES, ['waiting_approval'], true),
  dependency_wait: edge(UNASSIGNED_STATES, ['waiting_dependency'], true),
  dependency_failed: edge(UNASSIGNED_STATES, ['cancelled'], true),
  no_computer: edge(UNASSIGNED_STATES, ['waiting_worker', 'waiting_resource'], true),
  impossible: edge(UNASSIGNED_STATES, ['failed'], true),
  expire_waiting: edge(UNASSIGNED_STATES, ['failed'], true),
  cancel_unassigned: unsettledEdge(['cancelled']),
  native_approval: edge(['running', 'waiting_approval'], ['waiting_approval']),
  approval_answered: edge(['waiting_approval'], ['running']),
  cancel_assigned: unsettledEdge(['cancelling']),
  settle: unsettledEdge([...terminal]),
  revoke: edge(LIVE_STATES, ['needs_review']),
});
export const jobEdgeAllowed = (event: string, from: string, to: string) =>
  !!(JOB_EDGES as EdgeTable<JobEdge>)[event]?.to.includes(to) &&
  ((JOB_EDGES as EdgeTable<JobEdge>)[event]!.unsettled
    ? !terminal.has(from)
    : (JOB_EDGES as EdgeTable<JobEdge>)[event]!.from.includes(from));
