import type { ComputerManager } from './manager.ts';
import { HARD_LIMIT, MINUTE, PERSON_CONTROL_IDLE_MS } from './lease-state.ts';

export function status(manager: ComputerManager) {
  return {
    enabled: manager.enabled,
    workspaceId: manager.data.workspaceId,
    persistent: manager.provider.persistentComputers === true,
    limits: {
      concurrency: manager.concurrency,
      leaseMs: manager.leaseMs,
      hardLimitMs: HARD_LIMIT,
      idleMs: manager.idleMs,
    },
    budget: {
      limitMs: manager.budgetMs,
      usedMs: manager.data.spentMs,
      reservedMs: manager.reservation(),
    },
    roots: structuredClone(manager.data.roots),
    computers: manager.data.computers.map((c) => ({
      id: c.id,
      role: c.role,
      providerId: c.providerId,
      state: c.state,
      providerState: c.providerState,
      checkpointId: c.checkpointId,
      generation: c.generation,
      dirty: c.dirty,
      problem: c.problem,
      retained: c.state === 'paused',
      orphan: !!c.orphan,
      botId: c.botId ?? null,
      hostId: c.hostId ?? null,
      skipped: structuredClone(c.skipped ?? []),
      lastActivity: c.lastActivity ?? null,
      sandbox: c.sandbox?.state ?? null,
      controller: c.lease ? (c.control?.by ?? 'bot') : null,
      controlRevision: c.controlRevision ?? 0,
      controlSince: c.lease && c.control ? c.control.since : null,
      controlExpiresAt: c.lease && c.control ? c.control.lastInput + PERSON_CONTROL_IDLE_MS : null,
      needsHuman: c.lease ? !!c.needsHuman : false,
      needsHumanReason: c.lease ? (c.needsHuman?.reason ?? null) : null,
      needsHumanHost: c.lease ? (c.needsHuman?.host ?? null) : null,
      needsHumanAt: c.lease ? (c.needsHuman?.at ?? null) : null,
      lease: c.lease
        ? {
            jobId: c.lease.jobId,
            generation: c.generation,
            deadline: c.hardDeadline,
            persistent: c.persistent === true,
            warning: !c.persistent && manager.now() >= (c.startedAt as number) + 40 * MINUTE,
          }
        : null,
    })),
    checkpoints: structuredClone(manager.data.checkpoints),
    jobs: Object.values(manager.data.jobs).map((job) => ({ ...job })),
  };
}
