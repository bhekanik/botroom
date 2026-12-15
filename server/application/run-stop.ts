import { createHash } from 'node:crypto';
import { RunStop, RunStopReceipt } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, OperationIdentityConflict } from '../access/index.ts';
import type { ApplicationReceipts } from './receipts.ts';

type Run = {
  id: string;
  chatId: string;
  requestId: string;
  rootRunId: string;
  status: string;
  created: number;
};
type StopReceipt = ReturnType<typeof RunStopReceipt.parse>;

export type RunStopDependencies = {
  receipts: ApplicationReceipts;
  run: (id: string) => Run | null;
  currentRun: (chatId: string) => Run | null;
  runAccount: (runId: string) => string;
  canReadChat?: (account: string, chatId: string) => boolean;
  stop: (chatId: string) => Promise<void>;
  stopWorkSuperseded?: (chatId: string, runId: string, started: number) => boolean;
  soleAudience?: (chatId: string, account: string) => boolean;
  hasOutstandingWork?: (chatId: string) => boolean;
  stopChanged?: (chatId: string, account: string) => void;
};

const terminalRuns = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'expired',
  'unsent',
]);
export function stopPayloadHash(account: string, runId: string, expectedRevision?: number) {
  return createHash('sha256')
    .update(JSON.stringify(['run.stop', account, runId, expectedRevision ?? null]))
    .digest('hex');
}
const missing = (what: string) => new ApplicationFailure('not_found', `${what} not found.`);
const conflict = (message: string) => new ApplicationFailure('idempotency_conflict', message);

export function createRunStop(deps: RunStopDependencies) {
  const inFlight = new Set<string>();
  const inFlightRuns = new Map<string, number>();
  const stopKey = (account: string, operationId: string) => `${account}\0${operationId}`;
  const isInFlight = (account: string, operationId: string, runId?: string) =>
    inFlight.has(stopKey(account, operationId)) ||
    (runId !== undefined && (inFlightRuns.get(runId) ?? 0) > 0);
  const enterInFlight = (account: string, operationId: string, runId: string) => {
    const key = stopKey(account, operationId);
    inFlight.add(key);
    inFlightRuns.set(runId, (inFlightRuns.get(runId) ?? 0) + 1);
    return () => {
      inFlight.delete(key);
      const remaining = (inFlightRuns.get(runId) ?? 1) - 1;
      if (remaining > 0) inFlightRuns.set(runId, remaining);
      else inFlightRuns.delete(runId);
    };
  };

  function checkedRun(principal: Principal, id: string): Run {
    const run = deps.run(id);
    if (
      !run ||
      deps.runAccount(id) !== principal.account ||
      (deps.canReadChat && !deps.canReadChat(principal.account, run.chatId))
    )
      throw missing('Run');
    return run;
  }

  function stopReceipt(
    run: Run,
    operationId: string,
    status: 'pending' | 'cancellation_requested' | 'already_terminal' | 'unknown',
  ): StopReceipt {
    return RunStopReceipt.parse({
      operationId,
      operation: 'run.stop',
      runId: run.id,
      status,
      runStatus: run.status,
    });
  }

  async function stopRun(
    principal: Principal,
    runId: string,
    parsed: ReturnType<typeof RunStop.parse>,
  ): Promise<StopReceipt> {
    const run = checkedRun(principal, runId);
    if (parsed.expectedRevision !== undefined && parsed.expectedRevision !== run.created)
      throw conflict('Run changed since you opened it. Refresh before stopping.');
    const payloadHash = stopPayloadHash(principal.account, run.id, parsed.expectedRevision);
    const prior = deps.receipts.find(principal.account, parsed.operationId);
    if (prior) {
      if (
        prior.operation !== 'run.stop' ||
        prior.targetId !== run.id ||
        prior.payloadHash !== payloadHash
      )
        throw conflict('This operation identity already belongs to different input.');
      if (isInFlight(principal.account, parsed.operationId))
        return stopReceipt(run, parsed.operationId, 'pending');
    }
    const current = deps.currentRun(run.chatId);
    const delegatedRoot =
      !!current &&
      current.rootRunId === run.rootRunId &&
      (deps.hasOutstandingWork?.(run.chatId) || current.requestId.startsWith('delegate-result-'));
    if (!current || (current.id !== run.id && !delegatedRoot))
      throw conflict('This run is no longer current. Refresh before stopping.');
    if (prior) {
      if (prior.status === 'unknown' || prior.status === 'pending') {
        if ((inFlightRuns.get(run.id) ?? 0) > 0)
          return stopReceipt(run, parsed.operationId, 'pending');
        if (deps.stopWorkSuperseded?.(run.chatId, run.id, prior.created))
          throw conflict(
            'New work started after the earlier Stop. Refresh to see the current work.',
          );
        return resumeStop(principal, run, current, parsed.operationId, prior.result, prior.status);
      }
      return RunStopReceipt.parse(JSON.parse(prior.result));
    }
    if ((inFlightRuns.get(run.id) ?? 0) > 0) {
      const pending = stopReceipt(run, parsed.operationId, 'pending');
      let claimed;
      try {
        claimed = deps.receipts.claim({
          account: principal.account,
          operationId: parsed.operationId,
          operation: 'run.stop',
          targetId: run.id,
          payloadHash,
          pending,
        });
      } catch (error) {
        if (error instanceof OperationIdentityConflict) throw conflict(error.message);
        throw error;
      }
      if (
        !claimed.created &&
        claimed.receipt.status !== 'pending' &&
        claimed.receipt.status !== 'unknown'
      )
        return RunStopReceipt.parse(JSON.parse(claimed.receipt.result));
      return pending;
    }
    if (
      terminalRuns.has(run.status) &&
      terminalRuns.has(current.status) &&
      !deps.hasOutstandingWork?.(run.chatId)
    ) {
      const resumables = deps.receipts.resumableForTarget('run.stop', run.id);
      const succeededCreated = deps.receipts.earliestSucceededCreated('run.stop', run.id);
      const supersededSince = resumables.length
        ? Math.min(...resumables.map((entry) => entry.created))
        : succeededCreated !== null
          ? succeededCreated
          : run.status === 'cancelled'
            ? run.created
            : null;
      if (
        supersededSince !== null &&
        deps.stopWorkSuperseded?.(run.chatId, run.id, supersededSince)
      )
        throw conflict('New work started after the earlier Stop. Refresh to see the current work.');
      const receipt = stopReceipt(run, parsed.operationId, 'already_terminal');
      let claimed;
      try {
        claimed = deps.receipts.claim({
          account: principal.account,
          operationId: parsed.operationId,
          operation: 'run.stop',
          targetId: run.id,
          payloadHash,
          pending: receipt,
        });
      } catch (error) {
        if (error instanceof OperationIdentityConflict) throw conflict(error.message);
        throw error;
      }
      if (!claimed.created) return RunStopReceipt.parse(JSON.parse(claimed.receipt.result));
      const leaveInFlight = enterInFlight(principal.account, parsed.operationId, run.id);
      const needStop =
        resumables.length > 0 ||
        (succeededCreated === null && !!deps.soleAudience?.(run.chatId, principal.account));
      try {
        if (needStop)
          try {
            await deps.stop(run.chatId);
          } catch (error) {
            deps.receipts.complete(principal.account, parsed.operationId, 'unknown', {
              ...receipt,
              status: 'unknown',
            });
            deps.stopChanged?.(run.chatId, principal.account);
            throw new ApplicationFailure(
              'unavailable',
              error instanceof Error ? error.message : 'Stop could not be requested.',
              'unknown',
            );
          }
        deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', receipt);
        completeResumables(run);
        return receipt;
      } finally {
        leaveInFlight();
      }
    }
    const pending = stopReceipt(run, parsed.operationId, 'cancellation_requested');
    let claimed;
    try {
      claimed = deps.receipts.claim({
        account: principal.account,
        operationId: parsed.operationId,
        operation: 'run.stop',
        targetId: run.id,
        payloadHash,
        pending,
      });
    } catch (error) {
      if (error instanceof OperationIdentityConflict) throw conflict(error.message);
      throw error;
    }
    if (!claimed.created) {
      if (claimed.receipt.status === 'pending') {
        const now = deps.run(run.id);
        if (now && terminalRuns.has(now.status)) {
          const receipt = stopReceipt(now, parsed.operationId, 'already_terminal');
          deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', receipt);
          return receipt;
        }
        return pending;
      }
      return RunStopReceipt.parse(JSON.parse(claimed.receipt.result));
    }
    const leaveInFlight = enterInFlight(principal.account, parsed.operationId, run.id);
    try {
      try {
        await deps.stop(run.chatId);
      } catch (error) {
        deps.receipts.complete(principal.account, parsed.operationId, 'unknown', {
          ...pending,
          status: 'unknown',
        });
        deps.stopChanged?.(run.chatId, principal.account);
        throw new ApplicationFailure(
          'unavailable',
          error instanceof Error ? error.message : 'Stop could not be requested.',
          'unknown',
        );
      }
      const now = deps.run(run.id) ?? run;
      const receipt = stopReceipt(now, parsed.operationId, 'cancellation_requested');
      deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', receipt);
      completeResumables(now);
      return receipt;
    } finally {
      leaveInFlight();
    }
  }

  function completeResumables(run: Run) {
    const resumables = deps.receipts.resumableForTarget('run.stop', run.id);
    if (!resumables.length) return;
    const latest = deps.run(run.id) ?? run;
    const accounts = new Set<string>();
    for (const entry of resumables) {
      deps.receipts.complete(
        entry.account,
        entry.operationId,
        'succeeded',
        stopReceipt(latest, entry.operationId, 'already_terminal'),
      );
      accounts.add(entry.account);
    }
    for (const account of accounts) deps.stopChanged?.(run.chatId, account);
  }

  async function resumeStop(
    principal: Principal,
    run: Run,
    current: Run,
    operationId: string,
    stored: string,
    priorStatus: 'unknown' | 'pending',
  ): Promise<StopReceipt> {
    const attempted = RunStopReceipt.parse(JSON.parse(stored));
    const finished =
      attempted.runStatus !== undefined &&
      terminalRuns.has(attempted.runStatus) &&
      terminalRuns.has(run.status) &&
      terminalRuns.has(current.status) &&
      !deps.hasOutstandingWork?.(run.chatId);
    const otherResumables = deps.receipts
      .resumableForTarget('run.stop', run.id)
      .filter((entry) => entry.account !== principal.account || entry.operationId !== operationId);
    const leaveInFlight = enterInFlight(principal.account, operationId, run.id);
    try {
      if (
        !finished ||
        priorStatus === 'unknown' ||
        otherResumables.length > 0 ||
        deps.soleAudience?.(run.chatId, principal.account)
      )
        try {
          await deps.stop(run.chatId);
        } catch (error) {
          deps.receipts.complete(principal.account, operationId, 'unknown', {
            ...attempted,
            status: 'unknown',
          });
          deps.stopChanged?.(run.chatId, principal.account);
          throw new ApplicationFailure(
            'unavailable',
            error instanceof Error ? error.message : 'Stop could not be requested.',
            'unknown',
          );
        }
      const receipt = stopReceipt(
        deps.run(run.id) ?? run,
        operationId,
        finished ? 'already_terminal' : 'cancellation_requested',
      );
      deps.receipts.complete(principal.account, operationId, 'succeeded', receipt);
      completeResumables(run);
      deps.stopChanged?.(run.chatId, principal.account);
      return receipt;
    } finally {
      leaveInFlight();
    }
  }

  const isRunInFlight = (runId: string) => (inFlightRuns.get(runId) ?? 0) > 0;
  return { stopRun, isInFlight, isRunInFlight };
}
