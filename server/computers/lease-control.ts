import { decideLease } from './lease.machine.ts';
import { ComputerError, text } from '../../workers/protocol/computer-actions.ts';
import { PERSON_CONTROL_IDLE_MS, hostOf } from './lease-state.ts';
import type { ComputerManager, ControlEvent } from './manager.ts';
import type {
  ComputerFault,
  ComputerRecord,
  ControlView,
  JobRecord,
  LeaseGrant,
  PersonControl,
} from './records.ts';

const CONTAINMENT_CODES: ReadonlySet<string> = new Set([
  'contain_update_required',
  'containment_baseline_missing',
  'containment_survivors',
  'containment_reload_failed',
  'computer_not_running',
]);

async function containBeforeControl(manager: ComputerManager, c: ComputerRecord): Promise<void> {
  const { provider } = manager;
  if (!provider.contain || provider.containsTakeover?.(c.providerId) !== true)
    throw new ComputerError('contain_update_required');
  const deadline = manager.now() + 28_000;
  try {
    await manager.call(() => provider.contain!(c.providerId, { deadline }), deadline);
  } catch (error) {
    const code = (error as ComputerFault)?.code;
    throw new ComputerError(
      typeof code === 'string' && CONTAINMENT_CODES.has(code) ? code : 'containment_failed',
    );
  }
}

export function takeover(
  manager: ComputerManager,
  lease: LeaseGrant,
  { person, note = null }: { person: string; note?: string | null },
): Promise<ControlView> {
  return manager.serial(async () => {
    text(person, 'controller');
    if (!person.startsWith('person:')) throw new ComputerError('invalid_controller');
    if (note !== null) text(note, 'note', 500);
    const c = manager.checkLease(lease);
    manager.account();
    manager.expireControl(c);
    if (c.control) {
      if (c.control.by === person) return manager.controlOf(c);
      throw new ComputerError('controller_is_person');
    }
    if (c.state !== 'running' || manager.expired(c))
      throw new ComputerError('computer_not_running');
    const job = manager.data.jobs[c.lease.jobId];
    const decision = decideLease(
      {
        job: job?.status ?? null,
        reason: job?.reason ?? null,
        held: true,
        generation: c.generation,
      },
      { type: 'takeover' },
    );
    if (decision.disposition !== 'applied')
      throw new ComputerError(
        decision.disposition === 'refused' && decision.reason === 'not_leased'
          ? 'not_leased'
          : 'job_closed',
      );
    await containBeforeControl(manager, c);
    const now = manager.now(),
      before = { status: (job as JobRecord).status, revision: c.controlRevision ?? 0 };
    manager.applyJob(job as JobRecord, decision);
    c.control = { by: person, since: now, lastInput: now, note };
    c.controlRevision = before.revision + 1;
    try {
      manager.onControl({
        change: 'takeover',
        computerId: c.id,
        botId: c.botId ?? null,
        hostId: hostOf(c),
        jobId: c.lease.jobId,
        by: person,
        note,
      });
    } catch (error) {
      (job as JobRecord).status = before.status;
      c.control = null;
      c.controlRevision = before.revision;
      throw error;
    }
    manager.save();
    return manager.controlOf(c);
  });
}

export type HandbackOutcome = ControlView & {
  changed: boolean;
  hadNeedsHuman: boolean;
  lastHost: string | null;
};

export function handback(
  manager: ComputerManager,
  lease: LeaseGrant,
  { person, note = null }: { person: string; note?: string | null },
): Promise<HandbackOutcome> {
  return manager.serial(async () => {
    text(person, 'controller');
    if (note !== null) text(note, 'note', 500);
    const c = manager.checkLease(lease);
    const lastHost = c.needsHuman?.host ?? null;
    const hadNeedsHuman = Boolean(c.needsHuman);
    const timedOut = manager.expireControl(c);
    if (!c.control) {
      if (hadNeedsHuman && c.needsHuman) {
        c.needsHuman = null;
        manager.save();
      }
      return { ...manager.controlOf(c), changed: timedOut, hadNeedsHuman, lastHost };
    }
    if (c.control.by !== person) throw new ComputerError('controller_is_person');
    const control = c.control;
    const job = manager.data.jobs[c.lease.jobId];
    try {
      manager.returnControl(c, job, 'handed_back', { strict: true, note });
    } catch (error) {
      c.control = control;
      c.controlRevision = (c.controlRevision ?? 1) - 1;
      if (job) job.status = 'waiting_controller';
      throw error;
    }
    manager.save();
    return { ...manager.controlOf(c), changed: true, hadNeedsHuman, lastHost };
  });
}

export function controlOf(manager: ComputerManager, c: ComputerRecord): ControlView {
  return { controller: c.control?.by ?? 'bot', revision: c.controlRevision ?? 0 };
}

export function expireControl(manager: ComputerManager, c: ComputerRecord): boolean {
  if (!c.control || manager.now() - c.control.lastInput < PERSON_CONTROL_IDLE_MS) return false;
  manager.returnControl(c, c.lease ? manager.data.jobs[c.lease.jobId] : undefined, 'timed_out');
  manager.save();
  return true;
}

export function returnControl(
  manager: ComputerManager,
  c: ComputerRecord,
  job: JobRecord | undefined,
  outcome: ControlEvent['change'],
  { strict = false, note = null }: { strict?: boolean; note?: string | null } = {},
): void {
  const control = c.control as PersonControl;
  if (job) {
    const decision = decideLease(
      { job: job.status, reason: job.reason ?? null, held: !!c.lease, generation: c.generation },
      { type: 'handback' },
    );
    if (decision.disposition === 'applied') manager.applyJob(job, decision);
  }
  c.control = null;
  c.needsHuman = null;
  c.controlRevision = (c.controlRevision ?? 0) + 1;
  c.lastActivity = manager.now();
  const event = {
    change: outcome,
    computerId: c.id,
    botId: c.botId ?? null,
    hostId: hostOf(c),
    jobId: c.lease?.jobId ?? job?.id ?? null,
    by: control.by,
    ...(note ? { note } : {}),
    durationMs: Math.max(0, manager.now() - control.since),
  };
  if (strict) manager.onControl(event);
  else
    try {
      manager.onControl(event);
    } catch {}
}

export function endControl(
  manager: ComputerManager,
  c: ComputerRecord,
  job: JobRecord | undefined,
  outcome: ControlEvent['change'],
  reason: string,
): void {
  if (!c.control) return;
  const control = c.control;
  c.control = null;
  c.controlRevision = (c.controlRevision ?? 0) + 1;
  try {
    manager.onControl({
      change: outcome,
      computerId: c.id,
      botId: c.botId ?? null,
      hostId: hostOf(c),
      jobId: c.lease?.jobId ?? job?.id ?? null,
      by: control.by,
      reason,
      durationMs: Math.max(0, manager.now() - control.since),
    });
  } catch {}
}
