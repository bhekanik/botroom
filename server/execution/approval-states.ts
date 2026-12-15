import type { Engine } from './job-input.ts';
import type { Timestamp } from './job-records.ts';

export type ApprovalEdgeName = keyof typeof APPROVAL_EDGES;
export type ApprovalStatus = (typeof APPROVAL_EDGES)[ApprovalEdgeName]['from' | 'to'][number];
export type ApprovalPayload = {
  jobId: string;
  generation: number;
  workspaceId: string;
  deadline: Timestamp;
  engine: Engine;
  kind: string;
  nativeRequestId: string;
  sessionId: string;
  details: Record<string, unknown>;
};
export type StoredReview = {
  decision: string;
  reason: string;
  flagged: unknown[];
  command: string | null;
  level: string;
  ruleId: string | null;
  computer: { boundary: 'native' };
  context: string;
  ownerDecisionRequired?: true;
  capabilityId?: string;
};
export type ApprovalRow = {
  id: string;
  jobId: string;
  generation: number;
  workerId: string;
  fingerprint: string;
  payload: string;
  status: ApprovalStatus;
  decision: 'allow' | 'deny' | null;
  acknowledged: number;
  created: Timestamp;
  updated: number;
  review: string | null;
  released: number;
  checkError: string | null;
};
export type Approval = Omit<ApprovalRow, 'payload' | 'review'> & {
  payload: ApprovalPayload;
  review: StoredReview | null;
};
export type ApprovalPhase = {
  decision: 'undecided' | 'invalidated' | 'deny' | 'allow';
  review: 'held' | 'checked' | 'unchecked';
  delivery: 'acknowledged' | 'released' | 'not_sent';
};
export type ApprovalAnswer = { id: string; fingerprint: unknown; expectedRevision?: unknown };

export const APPROVAL_EDGES = Object.freeze({
  review: Object.freeze({
    from: Object.freeze(['pending'] as const),
    to: Object.freeze(['approved', 'denied', 'pending'] as const),
  }),
  hold: Object.freeze({
    from: Object.freeze(['pending', 'approved'] as const),
    to: Object.freeze(['pending'] as const),
  }),
  owner_decision: Object.freeze({
    from: Object.freeze(['pending'] as const),
    to: Object.freeze(['approved', 'denied'] as const),
  }),
  invalidate_released: Object.freeze({
    from: Object.freeze(['approved', 'denied'] as const),
    to: Object.freeze(['invalidated'] as const),
  }),
  invalidate_job: Object.freeze({
    from: Object.freeze(['pending', 'approved', 'denied', 'invalidated'] as const),
    to: Object.freeze(['invalidated'] as const),
  }),
});
export function approvalPhase(
  row: Pick<
    Approval,
    'status' | 'decision' | 'checkError' | 'review' | 'acknowledged' | 'released'
  >,
): ApprovalPhase {
  return {
    decision:
      row.status === 'pending'
        ? 'undecided'
        : row.status === 'invalidated'
          ? 'invalidated'
          : row.decision === 'deny'
            ? 'deny'
            : 'allow',
    review: row.checkError ? 'held' : row.review?.context ? 'checked' : 'unchecked',
    delivery: row.acknowledged ? 'acknowledged' : row.released ? 'released' : 'not_sent',
  };
}
