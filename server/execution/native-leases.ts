import {
  NATIVE_LEASE_CAPABILITY,
  progressCursor,
  sameNativeLease,
} from '../../workers/protocol/native-lease.ts';
import type { NativeLeaseWitness } from '../../workers/protocol/native-lease.ts';
import type { Execution } from './execution.ts';
import type { Job } from './job-records.ts';
import type { WorkerMessage } from './worker-protocol.ts';

export type NativeAuthority = { key: string; expiresAt: number };
type LeaseRow = NativeLeaseWitness & { authorityKey: string; acknowledged: number };

export function captureNativeAuthority(ex: Execution, job: Job) {
  if (job.input.kind !== 'agent' || job.input.engine !== 'codex') return;
  const authority = ex.nativeAuthority?.(job);
  if (
    !authority ||
    !Number.isSafeInteger(authority.expiresAt) ||
    authority.expiresAt <= job.deadline
  )
    return;
  ex.db
    .prepare('INSERT INTO execution_native_authorities VALUES (?,?,?)')
    .run(job.id, authority.key, authority.expiresAt);
}

export function nativeLease(ex: Execution, jobId: string): LeaseRow | undefined {
  return ex.db.prepare('SELECT * FROM execution_native_leases WHERE jobId=?').get(jobId) as
    | LeaseRow
    | undefined;
}

export function originalDeadline(ex: Execution, job: Job): number {
  return nativeLease(ex, job.id)?.authorityExpiresAt ?? job.deadline;
}

export function leaseWitness(lease: NativeLeaseWitness): NativeLeaseWitness {
  return {
    jobId: lease.jobId,
    generation: lease.generation,
    cursor: lease.cursor,
    revision: lease.revision,
    authorityExpiresAt: lease.authorityExpiresAt,
    runtimeLeaseExpiresAt: lease.runtimeLeaseExpiresAt,
  };
}

export function admitNativeLease(ex: Execution, job: Job): NativeLeaseWitness | undefined {
  const existing = nativeLease(ex, job.id);
  if (existing) return leaseWitness(existing);
  if (job.input.kind !== 'agent' || job.input.engine !== 'codex' || job.dispatchedAt) return;
  const worker = ex.workers().find((candidate) => candidate.id === job.workerId);
  if (!worker?.inventory.capabilities?.includes(NATIVE_LEASE_CAPABILITY)) return;
  const authority = ex.db
    .prepare('SELECT key,expiresAt FROM execution_native_authorities WHERE jobId=?')
    .get(job.id) as NativeAuthority | undefined;
  const current = ex.nativeAuthority?.(job);
  if (!current || current.key !== authority?.key || current.expiresAt !== authority.expiresAt)
    return;
  if (
    !authority ||
    !Number.isSafeInteger(authority.expiresAt) ||
    authority.expiresAt <= job.deadline
  )
    return;
  ex.db
    .prepare('INSERT OR IGNORE INTO execution_native_leases VALUES (?,?,?,?,?,?,?,?)')
    .run(job.id, job.generation, '', 0, authority.expiresAt, job.deadline, authority.key, 1);
  return leaseWitness(nativeLease(ex, job.id)!);
}

export function nativeAuthorityCurrent(ex: Execution, job: Job): boolean {
  const lease = nativeLease(ex, job.id);
  if (!lease) return true;
  const authority = ex.nativeAuthority?.(job);
  return (
    !!authority &&
    authority.key === lease.authorityKey &&
    authority.expiresAt === lease.authorityExpiresAt &&
    authority.expiresAt > ex.now()
  );
}

export function receiveNativeLease(ex: Execution, job: Job, message: WorkerMessage) {
  const lease = nativeLease(ex, job.id);
  if (
    !lease ||
    job.status !== 'running' ||
    job.deadline <= ex.now() ||
    lease.generation !== job.generation
  )
    return;
  const worker = ex.workers().find((candidate) => candidate.id === job.workerId);
  if (
    !nativeAuthorityCurrent(ex, job) ||
    !ex.todoAllowed(job) ||
    !worker ||
    worker.revoked ||
    !ex.workerAllows(worker, job) ||
    ex.authorize(job)?.decision !== 'allow'
  ) {
    ex.cancel(job.id);
    return;
  }
  if (message.type === 'native_progress') {
    const cursor = progressCursor(message.progress);
    if (!cursor) return;
    if (
      ex.db
        .prepare('SELECT 1 FROM execution_native_cursors WHERE jobId=? AND cursor=?')
        .get(job.id, cursor)
    ) {
      if (!lease.acknowledged && cursor === lease.cursor)
        ex.send(job.workerId!, { type: 'lease_grant', witness: leaseWitness(lease) });
      return;
    }
    if (!lease.acknowledged) return;
    const until = Math.min(ex.now() + ex.maxJobMs, lease.authorityExpiresAt);
    if (until <= job.deadline) return;
    ex.db.exec('BEGIN IMMEDIATE');
    try {
      ex.db.prepare('INSERT INTO execution_native_cursors VALUES (?,?)').run(job.id, cursor);
      ex.db
        .prepare(
          'UPDATE execution_native_leases SET cursor=?,revision=revision+1,runtimeLeaseExpiresAt=?,acknowledged=0 WHERE jobId=?',
        )
        .run(cursor, until, job.id);
      ex.db.exec('COMMIT');
    } catch (error) {
      ex.db.exec('ROLLBACK');
      throw error;
    }
    ex.send(job.workerId!, {
      type: 'lease_grant',
      witness: leaseWitness(nativeLease(ex, job.id)!),
    });
  } else if (message.type === 'lease_ack') {
    const witness = message.witness;
    if (!witness || !sameNativeLease(witness, lease) || lease.acknowledged) return;
    ex.db.exec('BEGIN IMMEDIATE');
    try {
      ex.db.prepare('UPDATE execution_native_leases SET acknowledged=1 WHERE jobId=?').run(job.id);
      ex.db
        .prepare(
          "UPDATE execution_jobs SET deadline=? WHERE id=? AND generation=? AND status='running'",
        )
        .run(lease.runtimeLeaseExpiresAt, job.id, job.generation);
      ex.db.exec('COMMIT');
    } catch (error) {
      ex.db.exec('ROLLBACK');
      throw error;
    }
  }
}
