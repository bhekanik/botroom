import { decidePhysical } from './physical.machine.ts';
import type { FenceOutcome } from './lease.machine.ts';
import type { PhysicalDecision } from './physical.machine.ts';
import { recoveryCase, recoveryRow } from './recovery-cases.ts';
import type { RecoveryCaseId, RecoveryFacts } from './recovery-cases.ts';
import { ComputerError, text } from '../../workers/protocol/computer-actions.ts';
import { ACTIVE, homeOf, hostOf } from './lease-state.ts';
import { refreshPersistentWithBackoff } from './lease-maintenance.ts';
import { adoptOrphans } from './reconcile-orphans.ts';
import type { ComputerManager, HomeDeletionEvent } from './manager.ts';
import type { HomeClearInput } from './home-clears.ts';
import type { ProviderInfo, ProviderRefresh, ProviderRemoveHome } from './provider.ts';
import type {
  Applied,
  CheckpointRecord,
  ComputerFault,
  ComputerRecord,
  HomeDelete,
  Lease,
  LeaseGrant,
  LeasedComputer,
} from './records.ts';

export function refreshEgress(manager: ComputerManager) {
  return manager.serial(async () => {
    let refreshed = 0,
      paused = 0,
      unsupported = 0;
    if (typeof manager.provider.refreshEgress !== 'function')
      return { refreshed, paused, unsupported };
    for (const c of manager.data.computers.filter(
      (item) => item.lease && item.state === 'running' && item.providerId,
    )) {
      try {
        const jobId = (c.lease as Lease).jobId;
        if (!c.tokens || c.tokens.jobId !== jobId || manager.secrets.get(c.id)?.jobId !== jobId)
          manager.mint(c, jobId);
        const egress = manager.egressFor({
          botId: c.botId ?? null,
          account: manager.accountOf(jobId),
        });
        const deadline = Math.min(c.hardDeadline, manager.now() + 30_000);
        await manager.call(
          () =>
            (manager.provider.refreshEgress as ProviderRefresh)(c.providerId, {
              deadline,
              egress,
              botId: c.botId ?? null,
              jobId,
              ...manager.egressOptions(c),
            }),
          deadline,
        );
        refreshed++;
      } catch (error) {
        if (
          (error as ComputerFault)?.code === 'invalid_computer_request' &&
          (error as ComputerFault).definitive === true
        ) {
          unsupported++;
          continue;
        }
        if (await manager.pause(c, 'egress_refresh_failed')) paused++;
      }
    }
    return { refreshed, paused, unsupported };
  });
}

export function release(
  manager: ComputerManager,
  lease: LeaseGrant,
  outcome: {
    status?: FenceOutcome;
    checkpointApprovalId?: string | null;
    keepIfControlled?: boolean;
  } = {},
) {
  return manager.serial(async () => {
    const c = manager.checkLease(lease);
    manager.account();
    manager.expireControl(c);
    if (outcome.keepIfControlled && c.control) {
      return {
        computerId: c.id,
        state: c.state,
        retained: true,
        paused: false,
        kept: true as const,
        checkpoint: null,
        checkpointProblem: null,
      };
    }
    const status = outcome.status ?? 'completed';
    if (!['completed', 'failed', 'cancelled', 'needs_review'].includes(status))
      throw new ComputerError('invalid_outcome');
    if (outcome.checkpointApprovalId != null) text(outcome.checkpointApprovalId, 'approval_id');
    const sourceGeneration = c.generation;
    manager.fence(c, status, 'released');
    let checkpoint: CheckpointRecord | null = null;
    let checkpointProblem: string | null = null;
    try {
      if (outcome.checkpointApprovalId && c.role === 'primary' && status === 'completed') {
        checkpoint = await manager.checkpoint(
          c,
          outcome.checkpointApprovalId,
          false,
          sourceGeneration,
        );
        if (checkpoint?.state !== 'committed')
          checkpointProblem = checkpoint?.problem ?? 'checkpoint_not_captured';
      }
    } catch {
      checkpointProblem = 'checkpoint_not_approved_or_expired';
    }
    const paused = await manager.pause(c);
    return {
      computerId: c.id,
      state: c.state,
      retained: true,
      paused,
      checkpoint: checkpoint ? { id: checkpoint.id, state: checkpoint.state } : null,
      checkpointProblem,
    };
  });
}

export function cancel(manager: ComputerManager, rootId: string) {
  return manager.serial(async () => {
    text(rootId, 'root_id');
    manager.data.roots[rootId] ??= { usedMs: 0, cancelled: false };
    manager.data.roots[rootId]!.cancelled = true;
    for (const job of Object.values(manager.data.jobs)) {
      if (job.rootId === rootId) manager.stepJob(job, { type: 'cancelRoot' });
    }
    manager.save();
    let unconfirmed = 0;
    for (const c of manager.data.computers.filter(
      (c) => c.rootId === rootId && c.state !== 'paused',
    )) {
      if (!(await manager.pause(c, 'cancelled'))) unconfirmed++;
    }
    if (unconfirmed > 0)
      throw new ComputerError('pause_unconfirmed', 'The computer provider did not confirm pause.');
    return manager.status();
  });
}

export function stopBot(manager: ComputerManager, botId: string): Promise<{ stopped: number }> {
  return manager.serial(async () => {
    text(botId, 'bot_id');
    let stopped = 0;
    for (const c of manager.data.computers.filter(
      (c) => (c.botId ?? null) === botId && c.state !== 'paused',
    )) {
      if (await manager.pause(c, 'stopped_by_owner')) stopped++;
    }
    return { stopped };
  });
}

export function clearHomes(manager: ComputerManager, input: HomeClearInput) {
  return manager.serial(() => {
    text(input.botId, 'bot_id');
    text(input.account, 'account');
    text(input.operationId, 'operation_id');
    return manager.homeClears.clear(input);
  });
}

export function forgetBot(manager: ComputerManager, botId: string) {
  return manager.serial(async () => {
    text(botId, 'bot_id');
    const theirs = manager.data.computers.filter((c) => (c.botId ?? null) === botId);
    for (const c of theirs) if (c.state !== 'paused') await manager.pause(c, 'bot_deleted');
    const homes = new Set(theirs.map((c) => homeOf(manager.data.workspaceId, botId, c.profile)));
    const home = homeOf(manager.data.workspaceId, botId);
    if (typeof manager.provider.removeHome !== 'function') {
      for (const c of theirs) c.botDeleted = true;
      manager.save();
      return { removed: 0, pending: theirs.length, hosts: [] };
    }
    const counts = new Map<string, number>();
    for (const c of theirs) {
      const hostId = hostOf(c);
      if (hostId) counts.set(hostId, (counts.get(hostId) ?? 0) + 1);
    }
    for (const hostId of counts.keys())
      for (const home of homes) {
        const providerIds = theirs
          .filter(
            (c) =>
              hostOf(c) === hostId &&
              homeOf(manager.data.workspaceId, botId, c.profile) === home &&
              c.providerId,
          )
          .map((c) => c.providerId as string);
        const entry = manager.data.homeDeletes.find(
          (item) => item.home === home && item.hostId === hostId,
        );
        if (entry) entry.providerIds = [...new Set([...(entry.providerIds ?? []), ...providerIds])];
        else manager.data.homeDeletes.push({ home, hostId, providerIds });
      }
    const ids = new Set(theirs.map((c) => c.id));
    manager.data.computers = manager.data.computers.filter((c) => !ids.has(c.id));
    manager.data.checkpoints = manager.data.checkpoints.filter(
      (cp) => (cp.botId ?? null) !== botId && !ids.has(cp.sourceId),
    );
    manager.save();
    const done = await manager.drainHomeDeletes();
    const hosts = [...counts].map(([hostId, computers]) => ({
      hostId,
      computers,
      state: [...homes].every((home) =>
        done.some((entry) => entry.home === home && entry.hostId === hostId),
      )
        ? 'removed'
        : 'queued',
    }));
    for (const host of hosts) manager.report({ ...host, home });
    for (const entry of done)
      if (!homes.has(entry.home))
        manager.report({ hostId: entry.hostId, home: entry.home, state: 'removed' });
    return {
      removed: theirs.length,
      pending: manager.data.homeDeletes.filter((entry) => homes.has(entry.home)).length,
      hosts,
    };
  });
}

export async function drainHomeDeletes(manager: ComputerManager): Promise<HomeDelete[]> {
  if (!manager.data.homeDeletes.length || typeof manager.provider.removeHome !== 'function')
    return [];
  const left: HomeDelete[] = [],
    done: HomeDelete[] = [];
  for (const entry of manager.data.homeDeletes) {
    try {
      await manager.call(() => (manager.provider.removeHome as ProviderRemoveHome)(entry));
      done.push(entry);
    } catch {
      left.push(entry);
    }
  }
  manager.data.homeDeletes = left;
  manager.save();
  return done;
}

export function report(manager: ComputerManager, event: HomeDeletionEvent): void {
  try {
    manager.onHomeDeletion(event);
  } catch {}
}

export { forgetStranded } from './reconcile-orphans.ts';

export function reconcile(manager: ComputerManager, options: { periodic?: boolean } = {}) {
  return manager.serial(() => manager.reconcileInternal(options));
}

export async function reconcileInternal(
  manager: ComputerManager,
  { periodic = false }: { periodic?: boolean } = {},
) {
  manager.account();
  for (const c of manager.data.computers) if (c.control) manager.expireControl(c);
  manager.forgetStranded();
  await manager.homeClears.prepare();
  for (const entry of await manager.drainHomeDeletes())
    manager.report({
      hostId: entry.hostId,
      home: entry.home,
      state: 'removed',
      reason: entry.reason,
    });
  manager.homeClears.finish();
  if (!manager.data.computers.length) {
    manager.reconciled = true;
    return manager.status();
  }
  let inventory: ProviderInfo[];
  try {
    inventory = await manager.call(() =>
      manager.provider.list({ labels: { botroomWorkspace: manager.data.workspaceId } }),
    );
  } catch {
    manager.reconciled = false;
    throw new ComputerError('provider_reconciliation_unavailable');
  }
  const inventoryById = new Map(inventory.map((info) => [info.id, info]));
  const inspectIds = [
    ...new Set(
      manager.data.computers
        .filter(
          (c): c is ComputerRecord & { providerId: string } =>
            !!c.providerId &&
            !(periodic && inventoryById.has(c.providerId)) &&
            !(periodic && c.state === 'paused' && !c.lease && c.problem === 'host_offline'),
        )
        .map((c) => c.providerId),
    ),
  ];
  const inspected = new Map<
    string,
    { ok: true; info: ProviderInfo | null } | { ok: false; error: unknown }
  >();
  await Promise.all(
    inspectIds.map(async (providerId) => {
      try {
        const info = await manager.call(() => manager.provider.inspect(providerId));
        inspected.set(providerId, { ok: true, info });
      } catch (error) {
        inspected.set(providerId, { ok: false, error });
      }
    }),
  );
  for (const c of manager.data.computers) {
    if (!c.providerId) {
      const found = inventory.filter(
        (info) =>
          info.labels?.botroomOperation === c.createOperation &&
          info.labels?.botroomComputer === c.id,
      );
      const adopted = recoveryCase({ stage: 'allocation', matches: found.length });
      if (adopted === 'adopt_allocation') {
        c.providerId = found[0]!.id;
        c.problem = recoveryRow(adopted).effect.problem;
        manager.save();
      } else {
        manager.step(c, { type: 'statusUnknown' });
        c.problem = recoveryRow(adopted as RecoveryCaseId).effect.problem;
        manager.save();
        continue;
      }
    }
    if (
      periodic &&
      c.state === 'paused' &&
      !c.lease &&
      c.problem === 'host_offline' &&
      !inventoryById.has(c.providerId)
    )
      continue;
    let info: ProviderInfo | null;
    try {
      if (periodic && inventoryById.has(c.providerId)) {
        info = inventoryById.get(c.providerId)!;
      } else if (inspected.has(c.providerId)) {
        const entry = inspected.get(c.providerId)!;
        if (!entry.ok) throw entry.error;
        info = entry.info;
      } else {
        info = await manager.call(() => manager.provider.inspect(c.providerId));
      }
    } catch (error) {
      const unread = recoveryCase({
        stage: 'inspect_failed',
        definitive: (error as ComputerFault)?.definitive === true,
        state: c.state,
        leased: !!c.lease,
        persistent: !!c.persistent,
        actionPending: !!c.actionPending,
      });
      if (unread === 'status_unknown') manager.step(c, { type: 'statusUnknown' });
      c.problem = recoveryRow(unread as RecoveryCaseId).effect.problem;
      manager.save();
      continue;
    }
    if (
      recoveryCase({ stage: 'identity', owned: !!manager.owned(c, info) }) === 'identity_mismatch'
    ) {
      manager.fence(c, 'needs_review', recoveryRow('identity_mismatch').effect.fence as string);
      manager.step(c, { type: 'identityMismatch' });
      c.identityMismatch = true;
      manager.save();
      continue;
    }
    const observed = recoveryCase({
      stage: 'observed',
      providerState: (info as ProviderInfo).state,
    });
    if (observed === 'provider_paused') {
      manager.step(c, { type: 'observedPaused' });
      if (c.lease)
        manager.fence(
          c,
          'needs_review',
          c.actionPending ? 'action_outcome_unknown' : 'provider_paused',
        );
      c.activeSince = null;
      c.problem = recoveryRow(observed).effect.problem;
      manager.settleAction(c, { type: 'providerPaused' });
      manager.save();
    } else if (observed === 'provider_running') {
      manager.step(c, { type: 'observedRunning' });
      c.activeSince ??= manager.now();
      const running = (): RecoveryFacts => ({
        stage: 'running',
        persistent: !!c.persistent,
        leased: !!c.lease,
        actionPending: !!c.actionPending,
        identityMismatch: !!c.identityMismatch,
        problem: c.problem ?? null,
        state: c.state,
        expired: () => manager.expired(c) as boolean,
        idle: () => manager.idle(c),
        needed: () => manager.needed(c),
        canUpgrade: () => !!manager.provider.supportsPersistent?.(c.providerId),
      });
      if (recoveryCase(running(), 'restore') === 'restore_running') {
        manager.step(c, { type: 'restore', permitted: true });
        c.problem = recoveryRow('restore_running').effect.problem;
        manager.save();
      }
      if (recoveryCase(running(), 'upgrade') === 'upgrade_persistent') {
        try {
          await manager.authorizedCall(c.jobId as string, 'acquire', () =>
            manager.provider.setTimeout(c.providerId, null),
          );
          c.persistent = true;
          manager.data.jobs[c.jobId as string]!.persistent = true;
          manager.save();
        } catch {}
      }
      const settled = recoveryCase(running());
      if (settled === 'pause_unresolved_action' || settled === 'pause_unneeded')
        await manager.pause(c, recoveryRow(settled).effect.problem as string);
      else if (settled === 'refresh_tokens')
        await refreshPersistentWithBackoff(manager, c as LeasedComputer, { periodic });
    } else {
      manager.step(c, { type: 'observedOther', observed: (info as ProviderInfo).state });
      c.problem = recoveryRow(observed as RecoveryCaseId).effect.problem;
      manager.save();
    }
  }
  await adoptOrphans(
    manager,
    inventory,
    (observed) =>
      (decidePhysical(null, { type: 'adopt', observed }) as Applied<PhysicalDecision>).state,
  );
  for (const cp of manager.data.checkpoints.filter((cp) => cp.state === 'pending')) {
    let exact: { id: string; name?: unknown }[] | null = null;
    try {
      const found = await manager.call(() =>
        manager.provider.listSnapshots({ sourceId: cp.sourceProviderId, name: cp.name }),
      );
      exact = found.filter((item) => item.name === cp.name);
    } catch {
      manager.settleCheckpoint(cp, { type: 'lookupUnavailable' });
    }
    if (
      exact &&
      manager.settleCheckpoint(cp, { type: 'lookedUp', matches: exact.length }).disposition ===
        'applied' &&
      cp.state === 'committed'
    ) {
      cp.providerId = exact[0]!.id;
      cp.committedAt = manager.now();
    }
    manager.save();
  }
  manager.reconciled = true;
  return manager.status();
}

export { status } from './manager-status.ts';

export async function close(manager: ComputerManager): Promise<void> {
  if (manager.closed) return;
  if (manager.closePromise) return manager.closePromise;
  manager.closing = true;
  clearInterval(manager.timer);
  manager.closePromise = manager.tail.then(async () => {
    for (const c of manager.data.computers.filter(
      (c) => ACTIVE.has(c.state) && (!c.persistent || !c.lease || c.actionPending),
    ))
      await manager.pause(c, 'manager_closed');
    await manager.provider.close?.();
    manager.closed = true;
  });
  manager.tail = manager.closePromise.catch(() => {});
  await manager.closePromise;
}
