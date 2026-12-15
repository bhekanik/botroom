import { randomUUID } from 'node:crypto';
import { approvalPayload } from '../protocol/approvals.ts';
import type { WorkerAgent } from '../agent.ts';
import type { NativeApprovalRequest } from '../native.ts';
import type { AgentJob, DispatchedJob } from './messages.ts';
import type { ApprovalRow, CountRow } from './rows.ts';
import type { PendingApproval } from './state.ts';

export function approvalsFor(agent: WorkerAgent, job: DispatchedJob) {
  return (
    job?.approvals === true &&
    (agent.config.approvals || (agent.config.generalExecution && job.fullAccess === true))
  );
}

export function sendApproval(agent: WorkerAgent, row: ApprovalRow) {
  agent.send({
    type: 'approval_request',
    jobId: row.job_id,
    generation: row.generation,
    approvalId: row.id,
    fingerprint: row.fingerprint,
    request: JSON.parse(row.request) as NativeApprovalRequest,
  });
}

export async function requestApproval(
  agent: WorkerAgent,
  job: AgentJob,
  request: NativeApprovalRequest,
  signal: AbortSignal,
) {
  const runtimeDeadline =
    agent.active?.id === job.id ? (agent.active.lease?.expiresAt ?? job.deadline) : job.deadline;
  const authorityDeadline = job.nativeLease?.authorityExpiresAt ?? job.deadline;
  if (
    signal.aborted ||
    runtimeDeadline <= Date.now() ||
    authorityDeadline <= Date.now() ||
    !agent.approvalsFor(job)
  )
    return false;
  const row = agent.row(job.id);
  if (!row || row.status !== 'running' || agent.active?.id !== job.id) return false;
  if (
    (agent.db.prepare('SELECT COUNT(*) AS n FROM approvals WHERE job_id=?').get(job.id) as CountRow)
      .n >= 32
  )
    throw new Error('Native approval limit reached');
  const { fingerprint } = approvalPayload(request, {
    jobId: job.id,
    generation: row.generation,
    workspaceId: job.workspaceId,
    deadline: authorityDeadline,
    engine: job.engine,
  });
  if (job.sessionId && job.sessionId !== request.sessionId)
    throw new Error('Approval native session mismatch');
  if (
    agent.db
      .prepare(
        "SELECT 1 FROM approvals WHERE job_id=? AND json_extract(request,'$.nativeRequestId')=? AND json_extract(request,'$.sessionId')=?",
      )
      .get(job.id, request.nativeRequestId, request.sessionId)
  )
    throw new Error('Native approval request ID reused');
  const id = randomUUID();
  agent.db
    .prepare(
      'INSERT INTO approvals(id,job_id,generation,fingerprint,request,deadline) VALUES (?,?,?,?,?,?)',
    )
    .run(id, job.id, row.generation, fingerprint, JSON.stringify(request), authorityDeadline);
  let resolve!: PendingApproval['resolve'];
  const decision: Promise<boolean> = new Promise((done) => {
    resolve = done;
  });
  const cancel = () => resolve(false);
  agent.pendingApprovals.set(id, { resolve, jobId: job.id });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    agent.sendApproval(
      agent.db.prepare('SELECT * FROM approvals WHERE id=?').get(id) as ApprovalRow,
    );
    return await decision;
  } finally {
    signal.removeEventListener('abort', cancel);
    agent.pendingApprovals.delete(id);
  }
}
