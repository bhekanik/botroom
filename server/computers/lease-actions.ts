import {
  ComputerError,
  actionAllowed,
  profileAllows,
  validateAction,
} from '../../workers/protocol/computer-actions.ts';
import { MINUTE } from './lease-state.ts';
import { logClose, logOpen, logRestarts } from './lease-action-log.ts';
import { noteSignIn } from './needs-human.ts';
import type { ComputerManager } from './manager.ts';
import type { ActResult, ProviderCallOptions, ProviderFileTransfer } from './provider.ts';
import type { ComputerAction, ComputerFault, LeaseGrant } from './records.ts';

export function canAct(manager: ComputerManager, lease: LeaseGrant, action: unknown): boolean {
  const c = manager.checkLease(lease);
  return actionAllowed(c.profile ?? 'general', validateAction(action));
}

export function readFile(manager: ComputerManager, lease: LeaseGrant, path: unknown) {
  return manager.transferFile(lease, 'readFile', path);
}

export function placeFile(
  manager: ComputerManager,
  lease: LeaseGrant,
  file: unknown,
  options?: { assertCurrent?: () => void },
) {
  return manager.transferFile(lease, 'placeFile', file, options);
}

export function transferFile(
  manager: ComputerManager,
  lease: LeaseGrant,
  operation: 'readFile' | 'placeFile',
  input: unknown,
  { assertCurrent = () => {} }: { assertCurrent?: () => void } = {},
): Promise<unknown> {
  return manager.serial(async () => {
    const write = operation === 'placeFile';
    manager.authorize(lease.jobId, write ? 'place_file' : 'read_file');
    const c = manager.checkLease(lease);
    manager.expireControl(c);
    if (c.control) throw new ComputerError('controller_is_person');
    if (write && c.profile === 'public') throw new ComputerError('action_not_permitted');
    if (!profileAllows(c.profile ?? 'general', write ? 'file_write' : 'file_read'))
      throw new ComputerError('action_not_permitted');
    if (typeof manager.provider[operation] !== 'function')
      throw new ComputerError('computer_file_unavailable');
    if (write && !manager.provider.egressBoundary?.(c.providerId))
      throw new ComputerError('attachment_proxy_required');
    if (c.state !== 'running' || manager.expired(c) || manager.idle(c))
      throw new ComputerError('computer_not_running');
    if (c.persistent) await manager.refreshPersistent(c);
    const deadline = c.persistent
      ? manager.now() + 30_000
      : Math.min(c.hardDeadline, manager.now() + 30_000);
    const current = () => {
      assertCurrent();
      manager.authorize(lease.jobId, write ? 'place_file' : 'read_file');
      manager.checkLease(lease);
      if (manager.expired(c) || manager.now() >= deadline)
        throw new ComputerError('deadline_or_budget');
    };
    const options: ProviderCallOptions = { deadline, assertCurrent: current };
    if (write) {
      if (
        !c.tokens ||
        c.tokens.jobId !== lease.jobId ||
        manager.secrets.get(c.id)?.jobId !== lease.jobId
      )
        manager.mint(c, lease.jobId);
      Object.assign(options, {
        egress: manager.egressFor({ botId: c.botId, account: manager.accountOf(lease.jobId) }),
        botId: c.botId,
        jobId: lease.jobId,
        ...manager.egressOptions(c),
      });
    }
    const fileName = (input as { name?: unknown } | null)?.name ?? input;
    const logId = logOpen(manager, c, lease.jobId, {
      file: write ? 'file_write' : 'file_read',
      target: typeof fileName === 'string' ? fileName.slice(0, 200) : null,
    });
    if (
      manager.openAction(c, write ? 'file_write' : 'file_read', write).disposition !== 'applied'
    ) {
      logClose(manager, logId, { outcome: 'unavailable', reason: 'action_outcome_unknown' });
      return manager.refuseOverUnknown(c);
    }
    manager.save();
    let dispatched = false;
    try {
      current();
      const file = await manager.authorizedCall(
        lease.jobId,
        write ? 'place_file' : 'read_file',
        () => {
          dispatched = true;
          return (manager.provider[operation] as ProviderFileTransfer)(
            c.providerId,
            input,
            options,
          );
        },
        deadline,
      );
      current();
      manager.settleAction(c, { type: 'respond', generation: c.generation, onTime: true }, true);
      c.lastActivity = manager.now();
      logClose(manager, logId, { outcome: 'ok' });
      return file;
    } catch (error) {
      logClose(manager, logId, {
        outcome: dispatched ? 'failed' : 'unavailable',
        reason: (error as ComputerFault).code ?? null,
      });
      if ((error as ComputerFault).code === 'egress_audit_failed') {
        manager.fence(c, 'needs_review', (error as { code: string }).code);
        await manager.pause(c, (error as { code: string }).code);
      }
      throw error;
    } finally {
      manager.settleAction(c, { type: 'fileFailed' }, dispatched);
      manager.save();
    }
  });
}

export function act(
  manager: ComputerManager,
  lease: LeaseGrant,
  action: unknown,
  prepareAction: ((action: ComputerAction) => unknown) | null = null,
  {
    person = null,
    byPerson = person !== null,
    actor = null,
  }: { person?: string | null; byPerson?: boolean; actor?: string | null } = {},
): Promise<ActResult> {
  return manager.serial(async () => {
    const validated: ComputerAction = validateAction(action);
    manager.authorize(lease.jobId, 'action');
    const c = manager.checkLease(lease);
    manager.account();
    manager.expireControl(c);
    const refuse = (code: string, decision: 'denied' | 'waited' = 'denied'): never => {
      logClose(
        manager,
        logOpen(manager, c, lease.jobId, validated, person ?? actor, decision, code),
        {
          outcome: 'failed',
          reason: code,
        },
      );
      throw new ComputerError(code);
    };
    if (person === null && c.control) refuse('controller_is_person', 'waited');
    if (person !== null && c.control?.by !== person) refuse('controller_is_bot', 'waited');
    if (!actionAllowed(c.profile ?? 'general', validated)) {
      if (
        validated.type === 'browse' &&
        validated.op === 'secret_fill' &&
        (c.profile ?? 'general') !== 'protected'
      ) {
        refuse('credential_requires_protected');
      }
      refuse('action_not_permitted');
    }
    if (byPerson && validated.type === 'browse') refuse('action_not_permitted');
    if (
      byPerson &&
      validated.type === 'shell' &&
      manager.provider.runsPersonShell?.(c.providerId) !== true
    )
      refuse('person_shell_update_required');
    let actionDeadline = c.persistent
      ? manager.now() + 30_000
      : Math.min(
          c.hardDeadline - Math.min(30_000, (c.hardDeadline - c.startedAt) / 10),
          c.startedAt + 45 * MINUTE,
        );
    if (
      c.state !== 'running' ||
      manager.expired(c) ||
      manager.now() >= actionDeadline ||
      manager.idle(c)
    ) {
      await manager.pause(c, 'deadline_or_budget');
      throw new ComputerError('deadline_or_budget');
    }
    if (c.persistent) {
      await manager.refreshPersistent(c);
      actionDeadline = manager.now() + 30_000;
    }
    const egress = manager.egressFor({
      botId: c.botId ?? null,
      account: manager.accountOf(lease.jobId),
    });
    if (
      !c.tokens ||
      c.tokens.jobId !== lease.jobId ||
      manager.secrets.get(c.id)?.jobId !== lease.jobId
    )
      manager.mint(c, lease.jobId);
    const logId = logOpen(manager, c, lease.jobId, validated, person ?? actor);
    if (
      manager.openAction(c, validated.type, validated.type !== 'screenshot').disposition !==
      'applied'
    ) {
      logClose(manager, logId, { outcome: 'unavailable', reason: 'action_outcome_unknown' });
      return manager.refuseOverUnknown(c);
    }
    manager.save();
    let dispatched = false;
    try {
      const requestedMs = (validated as { timeoutMs?: number }).timeoutMs;
      const budgetMs =
        typeof requestedMs === 'number'
          ? validated.type === 'browse'
            ? requestedMs + 5_000
            : requestedMs
          : 30_000;
      const deadline = Math.min(actionDeadline, manager.now() + budgetMs);
      const result = await manager.authorizedCall(
        lease.jobId,
        'action',
        () => {
          const step: ComputerAction = prepareAction
            ? validateAction(prepareAction(validated))
            : validated;
          dispatched = true;
          return manager.provider.act(c.providerId, step, {
            deadline,
            egress,
            botId: c.botId ?? null,
            jobId: lease.jobId,
            ...manager.egressOptions(c),
            ...(byPerson ? { person: true } : {}),
          });
        },
        deadline,
      );
      manager.authorize(lease.jobId, 'action');
      manager.account();
      if (manager.expired(c) || manager.now() >= actionDeadline)
        throw new ComputerError('deadline_or_budget');
      const confirmed = manager.settleAction(
        c,
        { type: 'respond', generation: c.generation, onTime: true },
        true,
      );
      if (confirmed.disposition !== 'applied' || confirmed.state !== 'confirmed')
        throw new ComputerError('action_outcome_unknown');
      c.lastActivity = manager.now();
      if (c.problem === 'host_offline') c.problem = null;
      if (person !== null && c.control) c.control.lastInput = manager.now();
      const {
        frame = null,
        restarted = null,
        ...visible
      }: ActResult = result && typeof result === 'object' ? result : {};
      const acted =
        result && typeof result === 'object'
          ? person === null
            ? noteSignIn(manager, c, validated, visible)
            : visible
          : result;
      manager.save();
      logClose(manager, logId, { outcome: acted?.ok === false ? 'failed' : 'ok' });
      if (restarted) logRestarts(manager, c, lease.jobId, restarted);
      try {
        manager.onActed({
          computerId: c.id,
          botId: c.botId ?? null,
          jobId: lease.jobId,
          action: validated,
          ok: acted?.ok !== false,
          frame,
          screen: validated.type === 'screenshot' ? result : null,
          ...(person !== null ? { person } : {}),
        });
      } catch {}
      return acted;
    } catch (error) {
      if (prepareAction && !dispatched) {
        logClose(manager, logId, {
          outcome: 'unavailable',
          reason: (error as ComputerFault)?.code ?? null,
        });
        manager.settleAction(c, { type: 'abandon' });
        manager.save();
        throw error;
      }
      if (
        c.persistent &&
        (error as ComputerFault)?.code === 'computer_host_unavailable' &&
        (error as ComputerFault).definitive === true
      ) {
        logClose(manager, logId, { outcome: 'unavailable', reason: 'computer_host_unavailable' });
        manager.settleAction(c, { type: 'refuse' }, dispatched);
        c.problem = 'host_offline';
        manager.save();
        throw error;
      }
      const reason =
        (error as ComputerFault)?.code === 'egress_audit_failed'
          ? 'egress_audit_failed'
          : 'action_outcome_unknown';
      logClose(manager, logId, { outcome: 'unknown', reason });
      manager.settleAction(c, { type: 'lose' }, dispatched);
      manager.fence(c, 'needs_review', reason);
      await manager.pause(c, reason);
      throw new ComputerError(reason);
    }
  });
}
