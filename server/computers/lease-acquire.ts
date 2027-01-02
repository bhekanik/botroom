import { randomUUID } from 'node:crypto';
import { decideLease } from './lease.machine.ts';
import type { JobStatus, LeaseDecision } from './lease.machine.ts';
import { decidePhysical } from './physical.machine.ts';
import type { PhysicalDecision } from './physical.machine.ts';
import { recoveryCase, recoveryPermits } from './recovery-cases.ts';
import { ComputerError, text, validateProfile } from '../../workers/protocol/computer-actions.ts';
import { ACTIVE, HARD_LIMIT, MINUTE, homeOf, mountedHomeOf, hostOf } from './lease-state.ts';
import type { AcquirePolicy, ComputerManager } from './manager.ts';
import type { Placement, ProviderInfo, ProviderPlace, ProviderReady } from './provider.ts';
import type {
  Applied,
  CheckpointRecord,
  ComputerFault,
  ComputerProfile,
  ComputerRecord,
  LeaseGrant,
  LeaseWait,
  LeasedComputer,
  SandboxRecord,
} from './records.ts';

export { refreshPersistent, reclaimIdle, needed, pause, checkpoint } from './lease-maintenance.ts';

export function renew(
  manager: ComputerManager,
  jobId: string,
  deadline = Infinity,
): Promise<LeaseGrant | null> {
  return manager.serial(async () => {
    text(jobId, 'job_id');
    if (typeof deadline !== 'number' || Number.isNaN(deadline))
      throw new ComputerError('invalid_deadline');
    const c = manager.data.computers.find((item) => item.lease?.jobId === jobId) as
        | LeasedComputer
        | undefined,
      job = manager.data.jobs[jobId];
    if (!c || !job || c.state !== 'running' || c.actionPending || manager.expired(c)) return null;
    if (c.persistent) {
      await manager.refreshPersistent(c);
      return manager.lease(c);
    }
    manager.authorize(jobId, 'acquire');
    const next = Math.min(deadline, manager.now() + manager.leaseMs, manager.now() + HARD_LIMIT);
    if (next <= c.hardDeadline) return manager.lease(c);
    await manager.authorizedCall(
      jobId,
      'acquire',
      () => manager.provider.setTimeout(c.providerId, manager.timeout(c, next), { deadline: next }),
      next,
    );
    job.deadline = next;
    c.hardDeadline = next;
    c.lease.deadline = next;
    c.startedAt = manager.now();
    c.lastActivity = manager.now();
    if (c.tokens) c.tokens.expiresAt = next;
    manager.save();
    return manager.lease(c);
  });
}

export function acquire(
  manager: ComputerManager,
  jobId: string,
  policy: AcquirePolicy = {},
): Promise<LeaseGrant | LeaseWait> {
  return manager.serial(async () => {
    text(jobId, 'job_id');
    if (policy.rootId != null) text(policy.rootId, 'root_id');
    if (policy.deadline != null && !Number.isFinite(policy.deadline))
      throw new ComputerError('invalid_deadline');
    if (policy.botId != null) text(policy.botId, 'bot_id');
    const profile = validateProfile(policy.profile ?? 'general') as ComputerProfile;
    if (!manager.reconciled) await manager.reconcileInternal();
    manager.authorize(jobId, 'acquire');
    manager.account();
    if (manager.homeClears.pending(policy.botId))
      return {
        status: 'waiting_resource',
        jobId,
        reason:
          'Computer files are still being cleared. The computer can start when every host confirms removal.',
      };
    let job = manager.data.jobs[jobId];
    if (job && policy.rootId != null && job.rootId !== policy.rootId)
      throw new ComputerError('job_root_mismatch');
    if (job && (job.botId ?? null) !== (policy.botId ?? null))
      throw new ComputerError('job_bot_mismatch');
    if (job && (job.profile ?? 'general') !== profile)
      throw new ComputerError('job_profile_mismatch');
    if (!job) {
      job = manager.data.jobs[jobId] = {
        id: jobId,
        rootId: policy.rootId ?? null,
        botId: policy.botId ?? null,
        profile,
        createdAt: manager.now(),
        status: (
          decideLease(
            { job: null, held: false, generation: 0 },
            { type: 'open' },
          ) as Applied<LeaseDecision>
        ).job as JobStatus,
        deadline: Math.min(
          policy.deadline ?? Infinity,
          manager.now() + manager.leaseMs,
          manager.now() + HARD_LIMIT,
        ),
      };
      if (job.rootId) manager.data.roots[job.rootId] ??= { usedMs: 0, cancelled: false };
      manager.save();
    }
    job.persistent = manager.provider.persistentComputers === true;
    if (policy.person === true) job.person = true;
    if (['completed', 'failed', 'cancelled'].includes(job.status))
      return {
        status: job.status as LeaseWait['status'],
        jobId,
        reason: job.reason ?? 'job_terminal',
      };
    if (job.persistent) await manager.reclaimIdle(jobId);
    const existing = manager.data.computers.find((c) => c.lease?.jobId === jobId);
    if (existing) {
      if (!existing.actionPending && !manager.expired(existing) && existing.state === 'running')
        return manager.lease(existing as LeasedComputer);
      await manager.pause(
        existing,
        existing.actionPending ? 'action_outcome_unknown' : 'deadline_or_budget',
      );
    }
    const stopped = manager.data.computers.find(
      (c) =>
        (c.jobId === jobId ||
          (job.persistent &&
            c.role === 'primary' &&
            c.botId === job.botId &&
            c.profile === job.profile)) &&
        recoveryPermits(c).resumable,
    );
    if (
      manager.stepJob(job, { type: 'recover', permitted: policy.recover === true && !!stopped })
        .disposition === 'applied'
    ) {
      job.deadline = Math.min(
        policy.deadline ?? Infinity,
        manager.now() + manager.leaseMs,
        manager.now() + HARD_LIMIT,
      );
      manager.save();
    }
    if (['completed', 'failed', 'cancelled', 'needs_review'].includes(job.status)) {
      return {
        status: job.status as LeaseWait['status'],
        jobId,
        reason: job.reason ?? 'job_terminal',
      };
    }
    if (!manager.enabled) return manager.wait(job, 'cloud_disabled');
    if (profile === 'public' && typeof manager.provider.egressBoundary !== 'function')
      return manager.wait(job, 'public_browser_unavailable');
    if (job.rootId && manager.data.roots[job.rootId]!.cancelled) {
      manager.stepJob(job, { type: 'cancelRoot' });
      manager.save();
      return { status: 'cancelled', jobId };
    }
    if (!job.persistent && manager.now() >= job.deadline) {
      manager.stepJob(job, { type: 'expire', reason: 'deadline_exceeded' });
      manager.save();
      return { status: 'cancelled', jobId, reason: job.reason };
    }
    if (job.persistent) job.deadline = manager.now() + manager.leaseMs;
    if (
      manager.data.computers.some(
        (c) => recoveryPermits(c).blocksAllocation && (c.botId ?? null) === (job.botId ?? null),
      )
    )
      return manager.wait(job, 'provider_operation_needs_review');
    const botId = job.botId ?? null;
    const mine = manager.data.computers.filter(
      (item) =>
        item.role === 'primary' &&
        (item.botId ?? null) === botId &&
        (item.profile ?? 'general') === (job.profile ?? 'general'),
    );
    const busy = mine.find((item) => item.lease) ?? null;
    const primaryBusy = !!busy;
    const targetHome = homeOf(manager.data.workspaceId, botId, job.profile);
    if (!primaryBusy && botId) {
      const sharedPeers = manager.data.computers.filter(
        (item) =>
          item.role === 'primary' &&
          (item.botId ?? null) === botId &&
          (item.profile ?? 'general') !== (job.profile ?? 'general') &&
          mountedHomeOf(manager.data.workspaceId, botId, item) === targetHome &&
          ACTIVE.has(item.state),
      );
      for (const peer of sharedPeers) {
        const peerBusy = Boolean(
          peer.actionPending ||
          peer.control ||
          (peer.jobId && manager.awaiting(peer.jobId) === true),
        );
        if (peerBusy) return manager.wait(job, 'computer_home_in_use');
        const paused = await manager.pause(peer, 'idle_or_recovery_or_budget');
        if (!paused) return manager.wait(job, 'computer_home_in_use');
      }
    }
    if (manager.data.computers.filter((c) => ACTIVE.has(c.state)).length >= manager.concurrency)
      return manager.wait(job, 'concurrency_limit');
    const spent = manager.used(jobId);
    const available = manager.budgetMs - spent.usedMs - spent.reservedMs;
    const duration = job.persistent
      ? manager.leaseMs
      : Math.min(job.deadline - manager.now(), available);
    if (duration < MINUTE) return manager.wait(job, 'cloud_budget_exhausted');
    const refused = manager.admit({ jobId, durationMs: duration, running: manager.running() });
    if (refused) return manager.wait(job, refused);
    let egress: string[];
    try {
      egress = manager.egressFor({ botId, account: manager.accountOf(jobId) });
    } catch (error) {
      if (error instanceof ComputerError) return manager.wait(job, error.code);
      throw error;
    }
    if (
      mine.some((item) =>
        manager.data.checkpoints.some((cp) => cp.sourceId === item.id && cp.state === 'pending'),
      )
    ) {
      return manager.wait(job, 'checkpoint_outcome_unknown');
    }
    let placement: Placement | null = null;
    if (!busy && botId && typeof manager.provider.place === 'function') {
      try {
        placement = await manager.call(
          () =>
            (manager.provider.place as ProviderPlace)({
              deadline: job.deadline,
              persistent: job.persistent,
            }),
          job.deadline,
        );
      } catch (error) {
        return manager.wait(
          job,
          typeof (error as ComputerFault)?.reason === 'string'
            ? (error as { reason: string }).reason
            : (error as ComputerFault)?.code || 'computer_host_unavailable',
          error as ComputerFault,
        );
      }
    }
    let c = (busy ??
      (placement
        ? mine.find((item) => hostOf(item) === placement.hostId)
        : mine[0])) as ComputerRecord;
    if (primaryBusy && !manager.baseline(botId, job.profile))
      return manager.wait(job, 'no_committed_clone_safe_checkpoint');
    if (
      primaryBusy &&
      manager.data.computers.filter((item) => item.role === 'copy').length >=
        (manager.config.maxRetainedCopies ?? 4)
    ) {
      return manager.wait(job, 'retained_copy_limit_owner_cleanup_required');
    }
    if (
      decideLease(
        { job: job.status, reason: job.reason ?? null, held: false, generation: 0 },
        { type: 'begin' },
      ).disposition !== 'applied'
    ) {
      return {
        status: job.status as LeaseWait['status'],
        jobId,
        reason: job.reason ?? 'job_terminal',
      };
    }
    if (job.person && typeof manager.provider.startsPersonDesktop !== 'function')
      return manager.wait(job, 'person_desktop_update_required');
    const creating = !c || primaryBusy;
    const moving =
      !creating && !!placement && mountedHomeOf(manager.data.workspaceId, botId, c) !== targetHome;
    if (moving && manager.provider.movesHome?.(placement!.hostId) !== true)
      return manager.wait(job, 'computer_home_move_update_required');
    if (creating) {
      c = {
        id: randomUUID(),
        role: primaryBusy ? 'copy' : 'primary',
        profile: job.profile ?? 'general',
        state: (decidePhysical(null, { type: 'create' }) as Applied<PhysicalDecision>).state,
        providerId: null,
        createOperation: randomUUID(),
        checkpointId: primaryBusy
          ? (manager.baseline(botId, job.profile) as CheckpointRecord).id
          : null,
        generation: 0,
        dirty: true,
        lease: null,
        botId,
        hostId: primaryBusy ? null : (placement?.hostId ?? null),
        ...(botId ? { home: targetHome } : {}),
      } as ComputerRecord;
      manager.data.computers.push(c);
    } else if (decidePhysical(c, { type: 'resume' }).disposition !== 'applied')
      return manager.wait(job, 'primary_not_ready');
    c.skipped = placement?.skipped ?? [];
    c.rootId = job.rootId;
    c.jobId = job.id;
    c.startedAt = manager.now();
    c.activeSince = manager.now();
    c.persistent = job.persistent;
    c.hardDeadline = Math.min(job.deadline, manager.now() + duration);
    c.lastActivity = manager.now();
    c.sandbox = null;
    if (!creating) manager.step(c, { type: 'resume' });
    manager.stepJob(job, { type: 'begin' });
    manager.save();
    manager.mint(c, jobId);
    let started = false;
    try {
      const options = {
        operationId: c.createOperation,
        labels: manager.labels(c),
        timeoutMs: manager.timeout(c),
        deadline: c.hardDeadline,
        egress,
        botId,
        jobId,
        ...manager.egressOptions(c),
        ...(job.person ? { person: true } : {}),
      };
      const placed =
        botId && typeof manager.provider.place === 'function'
          ? {
              hostId: c.hostId,
              egressHome: targetHome,
              ...(c.role === 'primary' ? { home: targetHome } : {}),
            }
          : {};
      const resumeOptions = moving ? { ...options, home: targetHome } : options;
      const info = (
        creating
          ? await manager.authorizedCall(
              jobId,
              'acquire',
              () =>
                manager.provider.create({
                  ...options,
                  ...placed,
                  checkpointId: c.checkpointId
                    ? (
                        manager.data.checkpoints.find(
                          (cp) => cp.id === c.checkpointId,
                        ) as CheckpointRecord
                      ).providerId
                    : null,
                }),
              c.hardDeadline,
            )
          : await manager.authorizedCall(
              jobId,
              'acquire',
              () => manager.provider.resume(c.providerId, resumeOptions),
              c.hardDeadline,
            )
      ) as ProviderInfo;
      started = true;
      c.providerId = text(info.id, 'provider_id');
      c.hostId ??= info.hostId ?? null;
      manager.save();
      if (info.imageRecreated === true)
        manager.onImageRecreated({ botId: c.botId ?? null, hostId: c.hostId ?? null, jobId });
      if (
        recoveryCase({ stage: 'identity', owned: !!manager.owned(c, info) }) === 'identity_mismatch'
      ) {
        c.identityMismatch = true;
        throw new ComputerError('provider_identity_mismatch');
      }
      if (moving) {
        if (info.home !== targetHome) throw new ComputerError('computer_home_move_unconfirmed');
        c.home = targetHome;
        manager.save();
      }
      manager.onHomeReady(c, (creating || moving) && info.freshHome === true);
      await manager.authorizedCall(
        jobId,
        'acquire',
        () =>
          manager.provider.setTimeout(c.providerId, manager.timeout(c), {
            deadline: c.hardDeadline,
          }),
        c.hardDeadline,
      );
      const ready = await manager.authorizedCall(
        jobId,
        'acquire',
        () => manager.provider.validate(c.providerId, { deadline: c.hardDeadline }),
        c.hardDeadline,
      );
      manager.recordSandbox(c, ready, jobId);
      manager.authorize(jobId, 'acquire');
      manager.must(c, { type: 'ready' });
      c.problem = null;
      manager.save();
      if (creating && c.role === 'primary' && manager.config.templateApprovalId) {
        const cp = await manager.checkpoint(c, manager.config.templateApprovalId, true);
        if (cp?.state !== 'committed') throw new ComputerError('baseline_unconfirmed');
      }
      manager.account();
      if (manager.expired(c)) throw new ComputerError('deadline_or_budget');
      const granted = decideLease(
        { job: job.status, reason: job.reason ?? null, held: !!c.lease, generation: c.generation },
        { type: 'grant' },
      );
      if (granted.disposition !== 'applied') throw new ComputerError('lease_not_granted');
      c.generation = granted.generation;
      c.lease = {
        leaseId: randomUUID(),
        jobId,
        rootId: job.rootId,
        generation: c.generation,
        deadline: c.hardDeadline,
      };
      c.control = null;
      manager.applyJob(job, granted);
      c.lastActivity = manager.now();
      manager.save();
      return manager.lease(c as LeasedComputer);
    } catch (error) {
      if (creating && !c.providerId && (error as ComputerFault)?.definitive === true) {
        manager.data.computers.splice(manager.data.computers.indexOf(c), 1);
        manager.secrets.delete(c.id);
        return manager.wait(
          job,
          (error as ComputerFault).code || 'provider_unavailable',
          error as ComputerFault,
        );
      }
      if (!creating && !started && (error as ComputerFault)?.definitive === true) {
        manager.account();
        c.activeSince = null;
        manager.step(c, { type: 'startRefused' });
        c.tokens = null;
        manager.secrets.delete(c.id);
        manager.save();
        return manager.wait(
          job,
          (error as ComputerFault).code || 'provider_unavailable',
          error as ComputerFault,
        );
      }
      manager.step(c, { type: 'startUnconfirmed' });
      c.problem = 'allocation_unconfirmed';
      manager.save();
      if (c.providerId && !c.identityMismatch) await manager.pause(c, 'allocation_unconfirmed');
      const fault = error as ComputerFault | undefined;
      const detail =
        typeof fault?.reason === 'string' && fault.reason
          ? fault.reason
          : typeof fault?.code === 'string' && fault.code
            ? fault.code
            : error instanceof Error && error.message
              ? error.message
              : undefined;
      return manager.wait(
        job,
        'allocation_unconfirmed_reconcile_required',
        detail ? { ...fault, reason: detail } : null,
      );
    }
  });
}

export function recordSandbox(
  manager: ComputerManager,
  c: ComputerRecord,
  ready: ProviderReady,
  jobId: string,
): void {
  const state = ready?.sandbox === 'on' || ready?.sandbox === 'refused' ? ready.sandbox : null;
  c.sandbox = state
    ? {
        state,
        ...(typeof ready.sandboxMessage === 'string' && ready.sandboxMessage
          ? { message: ready.sandboxMessage }
          : {}),
      }
    : null;
  if (state !== 'refused') return;
  const boot = Number.isSafeInteger(ready.boot) ? (ready.boot as number) : null;
  if (boot !== null && c.sandboxAudited === boot) return;
  manager.onSandboxRefused({
    botId: c.botId ?? null,
    hostId: c.hostId ?? null,
    jobId,
    message: (c.sandbox as SandboxRecord).message ?? '',
  });
  c.sandboxAudited = boot;
}
