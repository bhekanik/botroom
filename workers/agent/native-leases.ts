import { RuntimeLease, progressCursor, sameNativeLease } from '../protocol/native-lease.ts';
import type { EngineProgress, NativeLeaseWitness } from '../protocol/native-lease.ts';
import type { WorkerAgent } from '../agent.ts';
import type { DispatchedJob } from './messages.ts';

export function startNativeLease(
  agent: WorkerAgent,
  job: DispatchedJob,
  generation: number,
): RuntimeLease | undefined {
  const witness = job.nativeLease;
  if (!witness) return;
  if (
    job.kind !== 'agent' ||
    job.engine !== 'codex' ||
    witness.jobId !== job.id ||
    witness.generation !== generation ||
    witness.revision !== 0 ||
    witness.cursor !== '' ||
    !Number.isSafeInteger(witness.authorityExpiresAt) ||
    witness.authorityExpiresAt <= job.deadline ||
    witness.runtimeLeaseExpiresAt !== job.deadline ||
    job.deadline <= Date.now()
  )
    throw new Error('Invalid native lease witness');
  agent.db.prepare('INSERT INTO native_leases VALUES (?,?)').run(job.id, JSON.stringify(witness));
  return new RuntimeLease(job.deadline, witness.authorityExpiresAt);
}

export function nativeProgress(agent: WorkerAgent, jobId: string, progress: EngineProgress) {
  const active = agent.active;
  const row = agent.row(jobId);
  const cursor = progressCursor(progress);
  if (
    !active?.lease ||
    active.id !== jobId ||
    active.controller.signal.aborted ||
    active.lease.expiresAt <= Date.now() ||
    row?.status !== 'running' ||
    !cursor
  )
    return;
  if (
    !agent.db
      .prepare('INSERT OR IGNORE INTO native_cursors VALUES (?,?,?)')
      .run(jobId, cursor, JSON.stringify(progress)).changes
  )
    return;
  agent.send({ type: 'native_progress', jobId, generation: row.generation, progress });
}

export function acceptNativeLease(agent: WorkerAgent, witness: NativeLeaseWitness) {
  const active = agent.active;
  const row = agent.row(witness.jobId);
  if (
    !active?.lease ||
    active.id !== witness.jobId ||
    active.controller.signal.aborted ||
    row?.status !== 'running' ||
    row.generation !== witness.generation ||
    active.lease.expiresAt <= Date.now()
  )
    return;
  const stored = agent.db
    .prepare('SELECT witness FROM native_leases WHERE jobId=?')
    .get(witness.jobId) as { witness: string } | undefined;
  if (!stored) return;
  const previous = JSON.parse(stored.witness) as NativeLeaseWitness;
  if (
    witness.authorityExpiresAt !== previous.authorityExpiresAt ||
    !Number.isSafeInteger(witness.revision) ||
    !Number.isSafeInteger(witness.runtimeLeaseExpiresAt) ||
    witness.runtimeLeaseExpiresAt > previous.authorityExpiresAt ||
    !agent.db
      .prepare('SELECT 1 FROM native_cursors WHERE jobId=? AND cursor=?')
      .get(witness.jobId, witness.cursor)
  )
    return;
  if (witness.revision === previous.revision) {
    if (sameNativeLease(witness, previous))
      agent.send({
        type: 'lease_ack',
        jobId: witness.jobId,
        generation: witness.generation,
        witness,
      });
    return;
  }
  if (
    witness.revision !== previous.revision + 1 ||
    witness.runtimeLeaseExpiresAt <= previous.runtimeLeaseExpiresAt
  )
    return;
  agent.db
    .prepare('UPDATE native_leases SET witness=? WHERE jobId=?')
    .run(JSON.stringify(witness), witness.jobId);
  if (!active.lease.accept(witness.runtimeLeaseExpiresAt)) return;
  agent.send({ type: 'lease_ack', jobId: witness.jobId, generation: witness.generation, witness });
}
