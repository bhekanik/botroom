import { randomUUID } from 'node:crypto';
import { decideCheckpoint } from './checkpoint.machine.ts';
import type { CheckpointDecision } from './checkpoint.machine.ts';
import { ComputerError, text } from '../../workers/protocol/computer-actions.ts';
import { needsHumanActive } from './lease-state.ts';
import type { ComputerManager } from './manager.ts';
import type { ProviderInfo, ProviderRefresh } from './provider.ts';
import type {
  Applied,
  CheckpointRecord,
  ComputerFault,
  ComputerRecord,
  LeasedComputer,
  ProxyTokens,
} from './records.ts';

export async function refreshPersistent(
  manager: ComputerManager,
  c: LeasedComputer,
): Promise<void> {
  if (
    (c.tokens?.expiresAt as number) > manager.now() + manager.leaseMs / 2 &&
    manager.secrets.get(c.id)?.jobId === c.jobId &&
    !c.egressRefreshPending
  )
    return;
  manager.authorize(c.jobId, 'acquire');
  const deadline = manager.now() + 30_000;
  c.hardDeadline = manager.now() + manager.leaseMs;
  manager.data.jobs[c.jobId]!.deadline = c.hardDeadline;
  c.lease.deadline = c.hardDeadline;
  if (manager.secrets.get(c.id)?.jobId !== c.jobId) manager.mint(c, c.jobId);
  else (c.tokens as ProxyTokens).expiresAt = c.hardDeadline;
  c.egressRefreshPending = true;
  manager.save();
  const egress = manager.egressFor({ botId: c.botId ?? null, account: manager.accountOf(c.jobId) });
  if (manager.provider.refreshEgress) {
    await manager.authorizedCall(
      c.jobId,
      'acquire',
      () =>
        (manager.provider.refreshEgress as ProviderRefresh)(c.providerId, {
          deadline,
          egress,
          botId: c.botId ?? null,
          jobId: c.jobId,
          ...manager.egressOptions(c),
        }),
      deadline,
    );
  }
  manager.authorize(c.jobId, 'acquire');
  c.egressRefreshPending = false;
  manager.egressRefreshBackoff.delete(c.id);
  if (c.problem === 'egress_refresh_failed') c.problem = null;
  manager.save();
}

export async function refreshPersistentWithBackoff(
  manager: ComputerManager,
  c: LeasedComputer,
  { periodic = false }: { periodic?: boolean } = {},
): Promise<void> {
  const backoff = manager.egressRefreshBackoff.get(c.id);
  const sameProvider = !backoff?.providerId || backoff.providerId === c.providerId;
  const skip =
    c.problem === 'egress_refresh_failed' &&
    backoff &&
    sameProvider &&
    (backoff.nextAt === Infinity || (periodic && manager.now() < backoff.nextAt));
  if (skip) return;
  try {
    await manager.refreshPersistent(c);
    manager.egressRefreshBackoff.delete(c.id);
  } catch (error) {
    const attempts = (sameProvider ? (backoff?.attempts ?? 0) : 0) + 1;
    const nextAt =
      (error as ComputerFault)?.reason === 'egress_route_mismatch'
        ? Infinity
        : manager.now() + Math.min(5 * 60_000, 30_000 * 2 ** (attempts - 1));
    manager.egressRefreshBackoff.set(c.id, { attempts, nextAt, providerId: c.providerId });
    c.egressRefreshPending = true;
    c.problem = 'egress_refresh_failed';
    manager.save();
  }
}

export async function reclaimIdle(manager: ComputerManager, jobId: string): Promise<void> {
  for (const c of manager.data.computers) {
    if (
      !c.persistent ||
      !c.lease ||
      c.jobId === jobId ||
      c.state !== 'running' ||
      c.actionPending ||
      manager.now() - (c.lastActivity as number) < manager.idleMs
    )
      continue;
    if (!manager.needed(c)) await manager.pause(c, 'idle_or_recovery_or_budget');
  }
}

export function needed(manager: ComputerManager, c: ComputerRecord): boolean {
  if (c.control || needsHumanActive(manager, c)) return true;
  try {
    return (
      manager.inUse(c.jobId as string) !== false || manager.awaiting(c.jobId as string) === true
    );
  } catch {
    return true;
  }
}

export async function pause(
  manager: ComputerManager,
  c: ComputerRecord,
  reason = 'released',
): Promise<boolean> {
  manager.account();
  if (c.lease)
    manager.fence(
      c,
      ['cancelled', 'stopped_by_owner'].includes(reason) ? 'cancelled' : 'needs_review',
      reason,
    );
  c.tokens = null;
  manager.secrets.delete(c.id);
  manager.egressRefreshBackoff.delete(c.id);
  manager.step(c, { type: 'pause' });
  c.problem = reason;
  manager.save();
  if (!c.providerId || c.identityMismatch) {
    manager.step(c, { type: 'pauseImpossible' });
    manager.save();
    return false;
  }
  try {
    await manager.call(() =>
      manager.provider.pause(c.providerId, { deadline: manager.now() + 30_000 }),
    );
    const info = await manager.call(() => manager.provider.inspect(c.providerId));
    if (!manager.owned(c, info) || (info as ProviderInfo).state !== 'paused')
      throw new ComputerError('pause_unconfirmed');
    manager.account();
    c.activeSince = null;
    manager.step(c, { type: 'pauseConfirmed' });
    manager.settleAction(c, { type: 'providerPaused' });
    manager.save();
    return true;
  } catch {
    manager.step(c, { type: 'pauseUnconfirmed' });
    c.problem = 'pause_unconfirmed';
    manager.save();
    return false;
  }
}

export async function checkpoint(
  manager: ComputerManager,
  c: ComputerRecord,
  approvalId: string,
  template = false,
  generation = c.generation,
): Promise<CheckpointRecord | null> {
  if (c.lease || c.actionPending || c.role !== 'primary' || manager.expired(c)) return null;
  const approval = await manager.call(() =>
    manager.approveCheckpoint(approvalId, {
      computerId: c.id,
      providerId: c.providerId,
      jobId: c.jobId,
      generation,
      template,
      dirty: c.dirty,
    }),
  );
  if (
    !approval ||
    approval.cloneSafe !== true ||
    approval.identityFree !== true ||
    approval.quiescent !== true ||
    approval.sensitive !== false
  )
    throw new ComputerError('checkpoint_not_approved');
  manager.account();
  if (manager.expired(c)) throw new ComputerError('deadline_or_budget');
  const cp = {
    id: randomUUID(),
    operationId: randomUUID(),
    sourceId: c.id,
    sourceProviderId: c.providerId,
    generation,
    state: (decideCheckpoint(null, { type: 'request' }) as Applied<CheckpointDecision>).state,
    cloneSafe: true,
    approvalId,
    createdAt: manager.now(),
    botId: c.botId ?? null,
    profile: c.profile ?? 'general',
  } as CheckpointRecord;
  cp.name = `botroom-${cp.operationId}`;
  const from = c.state as 'running' | 'error';
  if (manager.step(c, { type: 'checkpointStart' }).disposition !== 'applied') return null;
  manager.data.checkpoints.push(cp);
  manager.save();
  try {
    const result = await manager.authorizedCall(
      c.jobId as string,
      'acquire',
      () =>
        manager.provider.snapshot(c.providerId, {
          operationId: cp.operationId,
          name: cp.name,
          deadline: c.hardDeadline,
        }),
      c.hardDeadline,
    );
    const snapshotId = text(result.id, 'snapshot_id');
    if (
      manager.settleCheckpoint(cp, {
        type: 'captured',
        source: { computerId: c.id, providerId: c.providerId },
      }).disposition !== 'applied'
    )
      throw new ComputerError('snapshot_source_mismatch');
    cp.providerId = snapshotId;
    cp.committedAt = manager.now();
    c.dirty = false;
    manager.step(c, { type: 'checkpointDone', from });
    manager.save();
    return cp;
  } catch (error) {
    manager.settleCheckpoint(cp, {
      type: (error as ComputerFault).definitive === true ? 'captureRefused' : 'captureUnconfirmed',
    });
    manager.step(c, { type: 'checkpointUnconfirmed' });
    c.problem = 'snapshot_unconfirmed';
    manager.save();
    return cp;
  }
}
