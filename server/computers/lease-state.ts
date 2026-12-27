import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { decideCheckpoint } from './checkpoint.machine.ts';
import type { CheckpointDecision, CheckpointEvent } from './checkpoint.machine.ts';
import { decideLease, leaseCurrent } from './lease.machine.ts';
import type { FenceOutcome, JobStatus, LeaseDecision, LeaseEvent } from './lease.machine.ts';
import { activeStates, decidePhysical } from './physical.machine.ts';
import type { PhysicalDecision, PhysicalEvent } from './physical.machine.ts';
import { decideAction } from './action.machine.ts';
import type { ActionDecision, ActionEvent } from './action.machine.ts';
import { ComputerError } from '../../workers/protocol/computer-actions.ts';
import type { ComputerManager, RunningComputer } from './manager.ts';
import type { EgressOptions, EgressToken, ProviderInfo } from './provider.ts';
import type {
  Applied,
  CheckpointRecord,
  ComputerFault,
  ComputerProfile,
  ComputerRecord,
  JobRecord,
  LeaseGrant,
  LeaseWait,
  LeasedComputer,
  PendingAction,
} from './records.ts';

export const MINUTE = 60_000;
export const HARD_LIMIT = 50 * MINUTE;
export const PERSON_CONTROL_IDLE_MS = 5 * MINUTE;
export const NEEDS_HUMAN_WAIT_MS = 15 * MINUTE;
export const ACTIVE = new Set(activeStates);

export function needsHumanActive(manager: ComputerManager, c: ComputerRecord): boolean {
  if (!c.lease || !c.needsHuman) return false;
  return manager.now() - c.needsHuman.at < NEEDS_HUMAN_WAIT_MS;
}

export const hostOf = (c: Pick<ComputerRecord, 'hostId' | 'providerId'>): string | null =>
  c.hostId ??
  (typeof c.providerId === 'string' && c.providerId.includes('/')
    ? c.providerId.split('/')[0]!
    : null);
export const homeOf = (
  workspaceId: string,
  botId: string | null,
  profile: ComputerProfile = 'general',
): string =>
  createHash('sha256')
    .update(`${workspaceId}\0${botId}${profile === 'public' ? '\0public' : ''}`)
    .digest('hex')
    .slice(0, 32);
export const tokenSecret = () => randomBytes(32).toString('base64url');
export const tokenHash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export function account(manager: ComputerManager) {
  const now = manager.now();
  for (const computer of manager.data.computers) {
    if (computer.activeSince == null) continue;
    const elapsed = Math.max(0, now - computer.activeSince);
    manager.data.spentMs += elapsed;
    if (computer.rootId) manager.data.roots[computer.rootId]!.usedMs += elapsed;
    computer.unbilledMs = (computer.unbilledMs || 0) + elapsed;
    computer.activeSince = Math.max(now, computer.activeSince);
  }
  manager.bill();
  manager.save();
}

export function bill(manager: ComputerManager) {
  for (const computer of manager.data.computers) {
    const ms = computer.unbilledMs || 0;
    if (ms <= 0 || (computer.activeSince != null && ms < MINUTE)) continue;
    const sequence = computer.billed || 0;
    const own = !manager.db.isTransaction;
    if (own) manager.db.exec('BEGIN IMMEDIATE');
    try {
      let recorded: boolean | void;
      try {
        recorded = manager.onUsage({
          id: `${manager.data.workspaceId}:${computer.id}:${sequence}`,
          computerId: computer.id,
          jobId: computer.jobId ?? null,
          rootId: computer.rootId ?? null,
          ms,
        });
      } catch {
        recorded = true;
      }
      if (recorded !== false) {
        computer.billed = sequence + 1;
        computer.unbilledMs = 0;
        manager.save();
      }
      if (own) manager.db.exec('COMMIT');
    } catch (error) {
      if (own) manager.db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function running(manager: ComputerManager): RunningComputer[] {
  const now = manager.now();
  return manager.data.computers
    .filter((c) => c.activeSince != null)
    .map((c) => ({
      jobId: c.jobId ?? null,
      unbilledMs: (c.unbilledMs || 0) + Math.max(0, now - (c.activeSince as number)),
      remainingMs: c.persistent ? 0 : Math.max(0, (c.hardDeadline ?? now) - now),
    }));
}

export function used(manager: ComputerManager, jobId: string | null) {
  const supplied = manager.usage({ jobId, running: manager.running() });
  if (supplied && Number.isFinite(supplied.usedMs) && Number.isFinite(supplied.reservedMs))
    return supplied;
  return { usedMs: manager.data.spentMs, reservedMs: manager.reservation() };
}

export function reservation(manager: ComputerManager, rootId?: string): number {
  return manager.data.computers
    .filter((c) => c.activeSince != null && !c.persistent && (!rootId || c.rootId === rootId))
    .reduce((sum, c) => sum + Math.max(0, c.hardDeadline - manager.now()), 0);
}

export function labels(manager: ComputerManager, c: ComputerRecord) {
  return {
    botroomWorkspace: manager.data.workspaceId,
    botroomComputer: c.labelComputer ?? c.id,
    botroomOperation: c.createOperation,
    botroomRole: c.labelRole ?? c.role,
    ...(c.profile && c.profile !== 'general' ? { botroomProfile: c.profile } : {}),
  };
}

export function owned(
  manager: ComputerManager,
  c: ComputerRecord,
  info: ProviderInfo | null | undefined,
) {
  return (
    info &&
    info.id === c.providerId &&
    Object.entries(manager.labels(c)).every(([k, v]) => info.labels?.[k] === v)
  );
}

export function baseline(
  manager: ComputerManager,
  botId: string | null = null,
  profile: ComputerProfile = 'general',
): CheckpointRecord | undefined {
  return manager.data.checkpoints
    .filter(
      (cp) =>
        cp.state === 'committed' &&
        cp.cloneSafe &&
        cp.providerId &&
        (cp.botId ?? null) === botId &&
        (cp.profile ??
          manager.data.computers.find((c) => c.id === cp.sourceId)?.profile ??
          'general') === profile,
    )
    .at(-1);
}

export function step(
  manager: ComputerManager,
  c: ComputerRecord,
  event: PhysicalEvent,
): PhysicalDecision {
  const decision = decidePhysical(c, event);
  if (decision.disposition !== 'applied') return decision;
  c.state = decision.state;
  if (decision.observed !== (c.providerState ?? null)) c.providerState = decision.observed;
  return decision;
}

export function must(manager: ComputerManager, c: ComputerRecord, event: PhysicalEvent): void {
  if (manager.step(c, event).disposition !== 'applied')
    throw new ComputerError('computer_state_refused');
}

export function settleAction(
  manager: ComputerManager,
  c: ComputerRecord,
  event: ActionEvent,
  dispatched = false,
): ActionDecision {
  const decision = decideAction(
    {
      pending: !!c.actionPending,
      leased: !!c.lease,
      dispatched,
      generation: c.actionPending?.generation ?? c.generation,
    },
    event,
  );
  if (decision.disposition !== 'applied') return decision;
  if (decision.state === 'idle' || decision.state === 'confirmed') c.actionPending = null;
  return decision;
}

export function openAction(
  manager: ComputerManager,
  c: ComputerRecord,
  type: PendingAction['type'],
  mutating: boolean,
): ActionDecision {
  const decision = decideAction(
    {
      pending: !!c.actionPending,
      leased: !!c.lease,
      dispatched: false,
      generation: c.actionPending?.generation ?? c.generation,
    },
    { type: 'prepare', generation: c.generation, mutating },
  );
  if (decision.disposition !== 'applied') return decision;
  c.actionPending = { id: randomUUID(), type, generation: c.generation };
  if (decision.markDirty) c.dirty = true;
  return decision;
}

export async function refuseOverUnknown(
  manager: ComputerManager,
  c: ComputerRecord,
): Promise<never> {
  manager.fence(c, 'needs_review', 'action_outcome_unknown');
  await manager.pause(c, 'action_outcome_unknown');
  throw new ComputerError('action_outcome_unknown');
}

export function settleCheckpoint(
  manager: ComputerManager,
  cp: CheckpointRecord,
  event: CheckpointEvent,
): CheckpointDecision {
  const decision = decideCheckpoint(cp, event);
  if (decision.disposition !== 'applied') return decision;
  cp.state = decision.state;
  if ('problem' in decision) cp.problem = decision.problem;
  return decision;
}

export function stepJob(
  manager: ComputerManager,
  job: JobRecord,
  event: LeaseEvent,
): LeaseDecision {
  const decision = decideLease(
    { job: job.status, reason: job.reason ?? null, held: false, generation: 0 },
    event,
  );
  if (decision.disposition === 'applied') manager.applyJob(job, decision);
  return decision;
}

export function applyJob(
  manager: ComputerManager,
  job: JobRecord,
  decision: Applied<LeaseDecision>,
): void {
  job.status = decision.job as JobStatus;
  if ('reason' in decision) job.reason = decision.reason;
}

export function wait(
  manager: ComputerManager,
  job: JobRecord,
  reason: string,
  error: ComputerFault | null = null,
): LeaseWait {
  const waited = manager.stepJob(job, {
    type: 'wait',
    reason,
    hostUnavailable: error?.code === 'computer_host_unavailable' && error.definitive === true,
  });
  if (waited.disposition !== 'applied')
    return {
      status: job.status as LeaseWait['status'],
      jobId: job.id,
      reason: job.reason ?? 'job_terminal',
    };
  manager.save();
  if (waited.effects.some((effect) => effect.type === 'job.hostUnavailable'))
    manager.onUnavailable(job.id);
  return {
    status: 'waiting_resource',
    jobId: job.id,
    reason,
    ...(error?.reason ? { detail: error.reason } : {}),
    ...(error?.largest ? { largest: error.largest } : {}),
    wake: 'retry acquire after reconcile or resource release',
  };
}

export function lease(manager: ComputerManager, c: LeasedComputer): LeaseGrant {
  manager.onLease(c, c.lease.jobId);
  return {
    status: 'leased',
    computerId: c.id,
    providerId: c.providerId,
    checkpointId: c.checkpointId,
    ...c.lease,
  };
}

export function checkLease(manager: ComputerManager, lease: LeaseGrant): LeasedComputer {
  const c = manager.data.computers.find((item) => item.id === lease?.computerId);
  if (!leaseCurrent(c, lease)) throw new ComputerError('stale_lease');
  return c as LeasedComputer;
}

export function fence(
  manager: ComputerManager,
  c: ComputerRecord,
  status: FenceOutcome,
  reason: string,
): void {
  const job = c.lease ? manager.data.jobs[c.lease.jobId] : undefined;
  const fenced = decideLease(
    {
      job: job?.status ?? null,
      reason: job?.reason ?? null,
      held: !!c.lease,
      generation: c.generation,
    },
    { type: 'fence', outcome: status, reason },
  );
  if (fenced.disposition === 'applied') manager.applyJob(job as JobRecord, fenced);
  c.generation = fenced.disposition === 'refused' ? c.generation + 1 : fenced.generation;
  manager.endControl(c, job, 'lease_ended', reason);
  c.needsHuman = null;
  c.lease = null;
  c.tokens = null;
  manager.secrets.delete(c.id);
  manager.save();
}

export function mint(manager: ComputerManager, c: ComputerRecord, jobId: string): void {
  const command = tokenSecret(),
    browser = tokenSecret();
  manager.secrets.set(c.id, { jobId, command, browser });
  c.tokens = {
    jobId,
    command: tokenHash(command),
    browser: tokenHash(browser),
    expiresAt: c.hardDeadline,
  };
  manager.save();
}

export function egressOptions(manager: ComputerManager, c: ComputerRecord): EgressOptions {
  const botId = c.botId ?? null,
    now = manager.now();
  let range: { cidr: string; expiresAt: number } | null | undefined = null,
    grants: Record<string, unknown> = {};
  try {
    range = botId ? manager.privateRangeFor(botId) : null;
  } catch {
    range = null;
  }
  const publicWeb = manager.provider.egressBoundary?.(c.providerId)?.publicWeb === true;
  const tokens: EgressToken[] = [];
  for (const item of manager.data.computers) {
    if (
      (item.botId ?? null) !== botId ||
      homeOf(manager.data.workspaceId, botId, item.profile) !==
        homeOf(manager.data.workspaceId, botId, c.profile) ||
      !item.tokens ||
      item.tokens.expiresAt <= now
    )
      continue;
    if (item !== c && item.lease?.jobId !== item.tokens.jobId) continue;
    const account = manager.accountOf(item.tokens.jobId);
    const door = manager.doorOf(item);
    for (const kind of ['command', 'browser'] as const) {
      tokens.push({
        hash: item.tokens[kind],
        jobId: item.tokens.jobId,
        kind,
        botId,
        account,
        expiresAt: item.tokens.expiresAt,
        ...(kind === 'browser' ? { given: door } : {}),
        ...(item.profile === 'public' ? { publicBrowsing: true } : {}),
        ...(publicWeb ? { publicWeb: true } : {}),
        range:
          item.profile !== 'public' && range && range.expiresAt > now
            ? { cidr: range.cidr, expiresAt: range.expiresAt }
            : null,
      });
    }
  }
  try {
    grants =
      manager.egressGrants({
        botId,
        account: c.tokens ? manager.accountOf(c.tokens.jobId) : 'owner',
      }) ?? {};
  } catch {
    grants = {};
  }
  const secrets = manager.secrets.get(c.id);
  return {
    ...(publicWeb ? { publicWeb: true } : {}),
    ...(c.profile === 'public' ? { publicBrowsing: true } : {}),
    tokens,
    grants,
    given: manager.doorOf(c),
    token: secrets?.command ?? null,
    browserToken: secrets?.browser ?? null,
  };
}

export function doorOf(manager: ComputerManager, c: ComputerRecord): string[] {
  if (
    !c.lease ||
    !c.providerId ||
    manager.provider.egressBoundary?.(c.providerId)?.browserDoor !== true
  )
    return [];
  try {
    return manager.doorHostsFor({ leaseId: c.lease.leaseId, jobId: c.lease.jobId }) ?? [];
  } catch {
    return [];
  }
}

export function expired(manager: ComputerManager, c: ComputerRecord) {
  return (
    !manager.enabled ||
    (!c.persistent &&
      (manager.now() >= c.hardDeadline ||
        manager.used(c.jobId ?? null).usedMs >= manager.budgetMs)) ||
    (c.rootId && manager.data.roots[c.rootId]!.cancelled)
  );
}

export function idle(manager: ComputerManager, c: ComputerRecord): boolean {
  if (c.persistent) return false;
  if (c.control) return false;
  if (needsHumanActive(manager, c)) {
    c.lastActivity = manager.now();
    manager.save();
    return false;
  }
  let waiting = false;
  if (c.lease) {
    try {
      waiting = manager.awaiting(c.lease.jobId) === true;
    } catch {
      waiting = false;
    }
  }
  if (waiting) {
    c.lastActivity = manager.now();
    manager.save();
    return false;
  }
  return manager.now() - (c.lastActivity as number) >= manager.idleMs;
}

export function timeout(
  manager: ComputerManager,
  c: ComputerRecord,
  deadline = c.hardDeadline,
): number | null {
  if (c.persistent) return null;
  const remaining = deadline - manager.now();
  return Math.max(1000, remaining - Math.min(2 * MINUTE, remaining / 10));
}
