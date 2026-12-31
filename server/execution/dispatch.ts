import { secretUseHosts, GENERAL_EXECUTION } from '../computers/index.ts';
import { admitNativeLease, nativeAuthorityCurrent } from './native-leases.ts';
import { HOME_WORKSPACE } from '../access/index.ts';
import { SYSTEM_BOT, SYSTEM_CHAT } from '../connectors/index.ts';
import {
  BROWSER_TABS_CAPABILITY,
  BROWSER_TABS_METADATA_CAPABILITY,
} from '../../workers/protocol/browser-tabs.ts';
import { T3_CODE_CAPABILITY } from '../../workers/protocol/t3-code.ts';
import { approvalPhase } from './approval-states.ts';
import type { ApprovalRow } from './approval-states.ts';
import { jobWrites, pinned } from './job-input.ts';
import type { ShellJob } from './job-input.ts';
import { refusalReason } from './job-reasons.ts';
import { decode } from './job-records.ts';
import type { Job, JobRow } from './job-records.ts';
import { terminal } from './job-states.ts';
import type { SessionRow, WorkerRecord } from './worker-records.ts';
import type { Execution } from './execution.ts';

export function impossibleRequirements(ex: Execution, job: Job) {
  const workers = ex.workers().filter((w) => !w.revoked && w.account === job.requester);
  if (!workers.length) return [];
  const missingFor = (w: WorkerRecord) => {
    if (
      job.input.kind === 'file' &&
      w.fileGrants.some(
        (g) => g.workspaceId === job.input.workspaceId && g.action === job.input.action,
      )
    )
      return [];
    return job.requirements.filter((c) => !ex.granted(w, c, job));
  };
  const perWorker = workers.map(missingFor);
  if (perWorker.some((m) => !m.length)) return [];
  const uncovered = job.requirements.filter((c) => perWorker.every((m) => m.includes(c)));
  return uncovered.length ? uncovered : perWorker.reduce((a, b) => (b.length < a.length ? b : a));
}
type DispatchRequest = Pick<
  Job,
  'input' | 'mode' | 'requirements' | 'principals' | 'botId' | 'chatId' | 'requester'
>;
export function homeJob(ex: Execution, job: DispatchRequest) {
  return (
    job.input.kind === 'shell' ||
    (!['connector', 'browser_tabs', 't3_code'].includes(job.input.kind) &&
      job.input.workspaceId === HOME_WORKSPACE)
  );
}
export function granted(
  ex: Execution,
  worker: WorkerRecord,
  capability: string,
  job: DispatchRequest,
) {
  if (
    ex.homeJob(job) &&
    worker.access !== 'off' &&
    (capability === GENERAL_EXECUTION || /^(engine|auth):/.test(capability))
  )
    return true;
  if (
    job.input.kind === 'connector' &&
    capability === `tool:${job.input.cli}` &&
    worker.access !== 'off'
  )
    return true;
  if (
    job.input.kind === 'browser_tabs' &&
    capability === BROWSER_TABS_CAPABILITY &&
    worker.access !== 'off'
  )
    return true;
  if (job.input.kind === 'browser_tabs' && capability === BROWSER_TABS_METADATA_CAPABILITY)
    return worker.inventory.capabilities?.includes(capability) === true;
  if (job.input.kind === 't3_code' && capability === T3_CODE_CAPABILITY && worker.access !== 'off')
    return true;
  return worker.capabilities.includes(capability);
}
export function workerAllows(ex: Execution, worker: WorkerRecord, job: DispatchRequest) {
  const principals = (JSON.parse(job.principals) as string[]).filter((id) => id !== SYSTEM_BOT);
  if (!principals.length && job.chatId !== SYSTEM_CHAT) principals.push(job.botId);
  if (worker.account !== job.requester) return false;
  if (['full', 'ask'].includes(job.mode) && worker.access === 'off') return false;
  if (pinned(job.input) && job.input.workerId !== worker.id) return false;
  if (job.input.kind === 'browser_tabs' && job.input.workerId !== worker.id) return false;
  if (job.input.kind === 't3_code' && job.input.workerId !== worker.id) return false;
  if (
    job.input.kind === 'connector' &&
    (job.input.workerId !== worker.id ||
      !worker.inventory.connectors?.[job.input.cli]?.accounts?.includes(job.input.account))
  )
    return false;
  return (
    job.requirements.every((c) => worker.inventory.capabilities?.includes(c)) &&
    principals.every((botId) => {
      const legacy =
        (worker.botIds.includes('*') || worker.botIds.includes(botId)) &&
        job.requirements.every((c) => ex.granted(worker, c, job));
      return (
        legacy ||
        (job.input.kind === 'file' &&
          worker.fileGrants.some(
            (grant) =>
              grant.botId === botId &&
              grant.workspaceId === job.input.workspaceId &&
              grant.action === job.input.action,
          ))
      );
    })
  );
}
export function dispatch(ex: Execution, job: Job) {
  if (!ex.todoAllowed(job)) {
    ex.cancel(job.id, undefined, { reasonCode: 'approval_denied' });
    return false;
  }
  const authorization = ex.authorize(job);
  if (authorization && authorization.decision !== 'allow') {
    ex.cancel(job.id, authorization.code, { reasonCode: refusalReason(authorization) });
    return false;
  }
  const worker = ex.workers().find((worker) => worker.id === job.workerId);
  if (!worker || worker.revoked || !ex.workerAllows(worker, job)) {
    ex.cancel(job.id, undefined, {
      reasonCode: !worker || worker.revoked ? 'worker_revoked' : 'not_eligible_computer',
    });
    return false;
  }
  const session =
    job.input.kind === 'agent'
      ? (ex.db
          .prepare(
            'SELECT nativeId,model FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?',
          )
          .get(job.chatId, job.input.engine, job.input.workspaceId) as
          | Pick<SessionRow, 'nativeId' | 'model'>
          | undefined)
      : null;
  let input = job.input;
  if (ex.usesSecrets(job)) {
    try {
      input = {
        ...(input as ShellJob),
        command: ex.secrets!.resolve((input as ShellJob).command, {
          account: job.requester,
          botId: job.botId,
          chatId: job.chatId,
          jobId: job.id,
          hosts: secretUseHosts((input as ShellJob).command),
        }),
      };
    } catch (error) {
      const unsent = !job.dispatchedAt;
      ex.cancel(job.id, undefined, { unsent, reasonCode: 'secret_unavailable' });
      ex.db
        .prepare('UPDATE execution_jobs SET reason=? WHERE id=?')
        .run(
          `${(error as Error).message} ${unsent ? 'No command was started.' : 'Cancellation requested; the command may already have started.'}`.slice(
            0,
            300,
          ),
          job.id,
        );
      return false;
    }
  }
  const until = Math.min(job.deadline, ex.now() + ex.maxJobMs);
  const nativeLease = admitNativeLease(ex, { ...job, deadline: until });
  ex.db
    .prepare('UPDATE execution_jobs SET dispatchedAt=?,deadline=? WHERE id=?')
    .run(ex.now(), until, job.id);
  ex.policy?.consumeJobCard(job.id);
  return ex.send(job.workerId!, {
    type: 'execute',
    generation: job.generation,
    job: {
      ...input,
      id: job.id,
      botId: job.botId,
      deadline: until,
      personalProfile:
        job.mode === 'full' &&
        worker.access === 'full' &&
        (job.input.kind === 'shell' || job.input.kind === 'agent'),
      ...(nativeLease ? { nativeLease } : {}),
      ...(job.input.kind === 'agent' && ex.approvalAllowed(job) ? { approvals: true } : {}),
      ...(job.input.kind === 'agent' && ['full', 'ask'].includes(job.mode)
        ? { fullAccess: true }
        : {}),
      ...(job.input.kind === 'agent' ? { writes: jobWrites(job.input) } : {}),
      ...(session && job.input.kind === 'agent'
        ? {
            sessionId: session.nativeId,
            ...(session.model && !job.input.model ? { model: session.model } : {}),
          }
        : {}),
    },
  });
}
export function tick(ex: Execution) {
  if (ex.dispatching || ex.closed) return;
  ex.dispatching = true;
  try {
    const active = ex.activeJobs();
    for (const job of active) {
      if (job.status !== 'cancelling' && !nativeAuthorityCurrent(ex, job)) {
        ex.cancel(job.id);
        continue;
      }
      if (job.status !== 'cancelling' && !ex.todoAllowed(job)) {
        ex.cancel(job.id, undefined, { reasonCode: 'approval_denied' });
        continue;
      }
      if (job.workerId && job.status !== 'cancelling') {
        const worker = ex.workers().find((worker) => worker.id === job.workerId);
        if (!worker || worker.revoked || !ex.workerAllows(worker, job)) {
          ex.cancel(job.id, undefined, {
            reasonCode: !worker || worker.revoked ? 'worker_revoked' : 'not_eligible_computer',
          });
          ex.db
            .prepare('UPDATE execution_jobs SET reason=? WHERE id=?')
            .run(
              'Executor grant revoked; cancellation requested. Already-dispatched effects are uncertain.',
              job.id,
            );
          continue;
        }
      }
      if (ex.policy && job.status !== 'cancelling') {
        const authorization = ex.authorize(job)!;
        if (pinned(job.input)) ex.auditShell(job, authorization);
        if (
          authorization.decision === 'deny' ||
          (job.workerId && authorization.decision !== 'allow')
        ) {
          ex.cancel(job.id, authorization.code, { reasonCode: refusalReason(authorization) });
          ex.db
            .prepare('UPDATE execution_jobs SET reason=? WHERE id=?')
            .run(
              `${authorization.reason} ${job.workerId ? 'Cancellation requested; already-dispatched effects are uncertain.' : 'No effect dispatched.'}`,
              job.id,
            );
          continue;
        }
        if (authorization.decision === 'ask') {
          if (Number.isFinite(authorization.deadline) && authorization.deadline! > job.deadline)
            ex.db
              .prepare('UPDATE execution_jobs SET deadline=? WHERE id=?')
              .run(authorization.deadline!, job.id);
          ex.move(job.id, 'policy_wait', 'waiting_approval', {
            reason: `Policy review ${authorization.cardId} required before dispatch.`,
          });
          continue;
        }
      }
      if (job.deadline <= ex.now()) {
        if (job.workerId) {
          ex.send(job.workerId, { type: 'cancel', jobId: job.id, generation: job.generation });
          if (job.status !== 'cancelling') ex.cancel(job.id, undefined, { reasonCode: 'deadline' });
        } else {
          ex.move(job.id, 'expire_waiting', 'failed', {
            reason: 'Deadline expired while waiting.',
            reasonCode: 'deadline',
            updated: ex.now(),
          });
          ex.event(job.id, 'failed', { reason: 'Deadline expired while waiting.' });
        }
        continue;
      }
      if (!job.workerId && job.input.dependsOn?.length) {
        const dependencies = job.input.dependsOn.map((id) => ex.job(id));
        if (dependencies.some((d) => !d || (terminal.has(d.status) && d.status !== 'completed'))) {
          ex.move(job.id, 'dependency_failed', 'cancelled', {
            reason: 'A prerequisite did not complete successfully; no process started.',
            reasonCode: 'prerequisite_not_completed',
            updated: ex.now(),
          });
          ex.event(job.id, 'cancelled', { reason: 'prerequisite_not_completed' });
          continue;
        }
        if (dependencies.some((d) => d!.status !== 'completed')) {
          ex.move(job.id, 'dependency_wait', 'waiting_dependency', {
            reason: 'Waiting for prerequisite job completion, not merely its approval.',
            updated: ex.now(),
          });
          continue;
        }
      }
      if (job.workerId) {
        for (const approval of ex.db
          .prepare(
            "SELECT * FROM execution_approvals WHERE jobId=? AND decision IS NOT NULL AND acknowledged=0 AND status IN ('approved','denied')",
          )
          .all(job.id) as (ApprovalRow & { decision: 'allow' | 'deny' })[]) {
          if (approval.decision === 'allow') {
            const checked = ex.approval(approval.id)!;
            try {
              if (
                approvalPhase(checked).review !== 'checked' ||
                ex.nativeContext(job, checked).context !== checked.review!.context
              )
                throw new Error('Native review changed.');
            } catch {
              if (approvalPhase(checked).delivery === 'released') {
                if (!ex.approvalAllowed(job)) ex.cancel(job.id);
                else ex.moveApproval(approval.id, 'invalidate_released', 'invalidated');
              } else ex.holdNativeApproval(approval.id);
              continue;
            }
          }
          if (!ex.approvalAllowed(job)) {
            ex.cancel(job.id);
            break;
          }
          if (
            job.status !== 'cancelling' &&
            ex.workers().some((w) => w.id === job.workerId && w.online)
          ) {
            if (approval.decision === 'allow')
              ex.db
                .prepare('UPDATE execution_approvals SET released=1 WHERE id=?')
                .run(approval.id);
            ex.send(job.workerId, {
              type: 'approval_decision',
              jobId: job.id,
              generation: job.generation,
              approvalId: approval.id,
              fingerprint: approval.fingerprint,
              decision: approval.decision,
            });
          }
        }
        if (
          ex.now() - job.dispatchedAt >= 2000 &&
          ex.connections.get(job.workerId)?.inventoryReady
        ) {
          if (job.status === 'cancelling') {
            ex.db
              .prepare('UPDATE execution_jobs SET dispatchedAt=? WHERE id=?')
              .run(ex.now(), job.id);
            ex.send(job.workerId, { type: 'cancel', jobId: job.id, generation: job.generation });
          } else if (!job.received && job.status === 'running') ex.dispatch(job);
        }
        continue;
      }
      const session =
        job.input.kind === 'agent'
          ? (ex.db
              .prepare(
                'SELECT * FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?',
              )
              .get(job.chatId, job.input.engine, job.input.workspaceId) as SessionRow | undefined)
          : null;
      const rejected: { workerId: string; name: string; reason: string }[] = [];
      const eligible = ex
        .workers()
        .filter((w) => w.account === job.requester)
        .filter((w) => {
          const missing = job.requirements.filter((c) => !w.inventory.capabilities?.includes(c));
          const principals = JSON.parse(job.principals) as string[];
          if (!principals.length) principals.push(job.botId);
          const reason = w.revoked
            ? 'revoked'
            : !w.online
              ? 'offline'
              : missing.length
                ? `missing ${missing.join(', ')}`
                : !ex.workerAllows(w, job)
                  ? 'bot not authorized for this capability scope'
                  : session && session.workerId !== w.id
                    ? 'session belongs to another worker'
                    : job.input.workerId && job.input.workerId !== w.id
                      ? 'computer override'
                      : '';
          if (reason) rejected.push({ workerId: w.id, name: w.name, reason });
          return !reason;
        });
      const impossible = ex.impossibleRequirements(job);
      if (impossible.length) {
        const shellFallback =
          job.input.kind === 'file' &&
          (job.input.action === 'read' || job.input.action === 'list') &&
          impossible.every((cap) => cap === 'file:read' || cap === 'file:list')
            ? ex
                .workers()
                .filter((w) => {
                  const principals = JSON.parse(job.principals) as string[];
                  if (!principals.length) principals.push(job.botId);
                  return (
                    w.account === job.requester &&
                    !w.revoked &&
                    w.online &&
                    w.access !== 'off' &&
                    (!job.input.workerId || job.input.workerId === w.id) &&
                    principals.every((id) => w.botIds.includes('*') || w.botIds.includes(id)) &&
                    w.inventory.capabilities?.includes('exec:general') &&
                    w.inventory.capabilities?.includes(`workspace:${job.input.workspaceId}`)
                  );
                })
                .map((w) => w.name)
            : [];
        const hint = shellFallback.length
          ? ` Paired computer ${shellFallback.join(', ')} has general execution on workspace ${job.input.workspaceId}: call computer_inventory and use computer_run (for example cat or ls) instead.`
          : '';
        const reason = `No paired computer is allowed to provide ${impossible.join(', ')}.${hint}`;
        ex.move(job.id, 'impossible', 'failed', {
          reason,
          reasonCode: 'not_eligible_computer',
          result: JSON.stringify({
            code: 'no_eligible_computer',
            missing: impossible,
            error: reason,
          }),
          updated: ex.now(),
        });
        ex.event(job.id, 'failed', { reason, code: 'no_eligible_computer', missing: impossible });
        continue;
      }
      const writes = (j: Job) => jobWrites(j.input);
      const reserved = (
        ex.db
          .prepare(
            "SELECT j.* FROM execution_jobs j WHERE j.workerId IS NOT NULL AND j.status NOT IN ('completed','failed','cancelled','needs_review') AND EXISTS (SELECT 1 FROM execution_approvals a WHERE a.jobId=j.id)",
          )
          .all() as JobRow[]
      ).map(decode);
      const conflictsOn = (w: WorkerRecord) =>
        reserved.some(
          (other) =>
            other.id !== job.id &&
            other.input.workspaceId === job.input.workspaceId &&
            (job.input.workspaceId !== HOME_WORKSPACE || other.workerId === w.id) &&
            (writes(job) || writes(other)),
        );
      const conflict = eligible.length > 0 && eligible.every(conflictsOn);
      const available = eligible
        .filter((w) => !w.activeJobs && !conflictsOn(w))
        .sort(
          (a, b) =>
            b.inventory.resources.freeMemory - a.inventory.resources.freeMemory ||
            a.inventory.resources.cpuLoad - b.inventory.resources.cpuLoad ||
            a.id.localeCompare(b.id),
        );
      if (!available.length) {
        const status = eligible.length ? 'waiting_resource' : 'waiting_worker';
        const reason = eligible.length
          ? conflict
            ? 'Workspace reserved by another unsettled task; independent work needs a nonconflicting workspace.'
            : 'Eligible computers are busy.'
          : rejected.length
            ? rejected
                .map((r) => `${r.name}: ${r.reason}`)
                .join('; ')
                .slice(0, 1800)
            : `No paired computer provides ${job.requirements.join(', ')}.`;
        if (job.status !== status || job.reason !== reason) {
          ex.move(job.id, 'no_computer', status, { reason, updated: ex.now() });
          ex.event(job.id, status, { reason, rejected });
        }
        continue;
      }
      const worker = available[0]!;
      const generation = job.generation + 1;
      const mode = pinned(job.input)
        ? worker.access
        : job.input.kind === 'agent' &&
            worker.access !== 'off' &&
            worker.inventory.capabilities?.includes(GENERAL_EXECUTION)
          ? worker.access
          : '';
      if (
        !ex.move(job.id, 'place', 'running', {
          workerId: worker.id,
          generation,
          mode,
          reason: `${worker.name}: authorized capabilities available; ranked by free memory, CPU load, then ID.`,
          updated: ex.now(),
        })
      )
        continue;
      ex.event(job.id, 'placed', {
        workerId: worker.id,
        name: worker.name,
        rejected,
        requirements: job.requirements,
      });
      const sent = ex.dispatch(ex.job(job.id)!);
      if (!sent && !terminal.has(ex.job(job.id)!.status))
        ex.event(job.id, 'dispatch_unconfirmed', {
          reason: 'Wait for worker reconciliation; operation will not be reassigned.',
        });
    }
  } catch (error) {
    console.error(`Execution dispatch failed: ${(error as Error | undefined)?.message}`);
  } finally {
    ex.dispatching = false;
  }
}
