import type { WorkerAgent } from '../agent.ts';
import type { ReceivedMessage } from './messages.ts';
import type { ApprovalRow, CountRow, JobRow } from './rows.ts';
import type { ActiveJob, CoordinatorSocket } from './state.ts';
import { validName } from './names.ts';
import { receiptDecision } from './receipt-protocol.ts';
import { acceptNativeLease } from './native-leases.ts';
import { parseNativeLeaseWitness } from '../protocol/native-lease.ts';

export const MAX_JOBS = 2048;

export async function handleMessage(
  agent: WorkerAgent,
  message: ReceivedMessage,
  socket: CoordinatorSocket | null = null,
) {
  if (agent.closed || !message || typeof message !== 'object') return;
  const { type, jobId, generation } = message;
  if (type === 'lease_grant') {
    const witness = parseNativeLeaseWitness(message.witness);
    if (witness) acceptNativeLease(agent, witness);
    return;
  }
  if (type === 'execute') return agent.execute(message.job, generation);
  if (type === 'computer') return agent.computerCall(message, socket);
  if (type === 'recheck_boundary') return agent.recheckBoundary();
  if (type === 'computer_file_chunk') {
    if (agent.computers && agent.socket === socket) agent.fileInputs.chunk(socket, message);
    return;
  }
  if (!validName(jobId) || !Number.isSafeInteger(generation)) return;
  const retired = agent.retention.retired(jobId),
    row = agent.row(jobId);
  const disposition = receiptDecision(type, {
    row,
    retired,
    generation,
    active: agent.active?.id === jobId,
  });
  if (disposition === 'report-tombstone') {
    agent.sendRetired(retired!);
    return;
  }
  if (disposition === 'tombstone') {
    const result = {
      output: '',
      exitCode: 0,
      error: 'Cancelled before receipt; no process started.',
    };
    agent.compactJournal();
    if ((agent.db.prepare('SELECT count(*) AS n FROM jobs').get() as CountRow).n < MAX_JOBS) {
      agent.db
        .prepare("INSERT INTO jobs(id,generation,status,result) VALUES (?,?,'cancelled',?)")
        .run(jobId, generation, JSON.stringify(result));
      agent.sendCompletion(agent.row(jobId)!);
    } else
      agent.sendRetired(agent.retention.recordNotStarted(jobId, generation, 'cancelled', result));
    return;
  }
  if (disposition === 'decide') {
    const approval =
      typeof message.approvalId === 'string' &&
      (agent.db.prepare('SELECT * FROM approvals WHERE id=?').get(message.approvalId) as
        | ApprovalRow
        | undefined);
    if (
      !approval ||
      approval.job_id !== jobId ||
      approval.generation !== generation ||
      approval.fingerprint !== message.fingerprint ||
      !['allow', 'deny'].includes(message.decision)
    )
      return;
    if (approval.decision) {
      if (approval.decision === message.decision)
        agent.send({
          type: 'approval_ack',
          jobId,
          generation,
          approvalId: approval.id,
          fingerprint: approval.fingerprint,
          decision: approval.decision,
        });
      return;
    }
    const waiting = agent.pendingApprovals.get(approval.id);
    if (
      !(
        agent.config.approvals ||
        (agent.config.generalExecution && agent.active?.job?.fullAccess === true)
      ) ||
      !waiting ||
      (row as JobRow).status !== 'running' ||
      agent.active?.id !== jobId ||
      agent.active.controller.signal.aborted ||
      approval.deadline <= Date.now()
    )
      return;
    agent.db
      .prepare('UPDATE approvals SET decision=? WHERE id=? AND decision IS NULL')
      .run(message.decision, approval.id);
    waiting.resolve(message.decision === 'allow');
    agent.send({
      type: 'approval_ack',
      jobId,
      generation,
      approvalId: approval.id,
      fingerprint: approval.fingerprint,
      decision: message.decision,
    });
    return;
  }
  if (disposition === 'settle') {
    agent.db.exec('BEGIN IMMEDIATE');
    try {
      agent.db
        .prepare('UPDATE jobs SET acked=1 WHERE id=? AND generation=?')
        .run(jobId, generation);
      agent.db.prepare('DELETE FROM events WHERE job_id=?').run(jobId);
      agent.db.exec('COMMIT');
    } catch (error) {
      agent.db.exec('ROLLBACK');
      throw error;
    }
    agent.compactJournal();
  } else if (disposition === 'abort-active') {
    agent.active!.controller.abort();
    await (agent.active as ActiveJob).promise;
  }
}
