import { createHash } from 'node:crypto';
import {
  ApprovalDecision,
  ApprovalRecheck,
  ApprovalRecheckReceipt,
  ApprovalDecisionReceipt,
  RunStop,
  type DecisionReceiptValue,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, OperationIdentityConflict } from '../access/index.ts';
import type { ApplicationReceipts } from './receipts.ts';
import { createRunStop, type RunStopDependencies } from './run-stop.ts';

type Approval = {
  id: string;
  jobId: string;
  generation: string | number;
  workerId: string;
  fingerprint: string;
  status: string;
  decision?: string | null;
  created: number;
  updated: number;
  payload?: unknown;
  review?: unknown;
  checkError?: string | null;
  released?: number;
};
export type DecisionDependencies = {
  receipts: ApplicationReceipts;
  approval: (id: string) => Approval | null;
  decide: (input: {
    id: string;
    fingerprint: string;
    decision: 'allow' | 'deny';
    dwellMs?: number;
    expectedRevision?: number;
  }) => Approval;
  recheck?: (input: {
    id: string;
    fingerprint: string;
    expectedRevision: number;
  }) => Approval | null;
  approvalAccount: (workerId: string) => string;
  approvalAuthorized?: (id: string, account: string) => boolean;
} & RunStopDependencies;

const hash = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const missing = (what: string) => new ApplicationFailure('not_found', `${what} not found.`);
const conflict = (message: string) => new ApplicationFailure('idempotency_conflict', message);

export function createDecisionApplication(deps: DecisionDependencies) {
  const stop = createRunStop(deps);
  async function stopRun(principal: Principal, runId: string, input: unknown) {
    const validation = RunStop.safeParse(input);
    if (!validation.success)
      throw new ApplicationFailure('invalid_input', 'Send a valid operationId.');
    return stop.stopRun(principal, runId, validation.data);
  }
  function checkedApproval(principal: Principal, id: string): Approval {
    const approval = deps.approval(id);
    if (
      !approval ||
      deps.approvalAccount(approval.workerId) !== principal.account ||
      (deps.approvalAuthorized && !deps.approvalAuthorized(id, principal.account))
    )
      throw missing('Approval');
    return approval;
  }

  function approvalReceipt(
    approval: Approval,
    operationId: string,
    decision: 'allow' | 'deny',
  ): DecisionReceiptValue {
    return ApprovalDecisionReceipt.parse({
      operationId,
      operation: 'approval.decide',
      approvalId: approval.id,
      decision,
      status: ['approved', 'denied', 'invalidated'].includes(approval.status)
        ? approval.status
        : approval.status === 'pending'
          ? 'pending'
          : 'unknown',
      ...(approval.generation === undefined || approval.generation === null
        ? {}
        : { generation: String(approval.generation) }),
    });
  }

  async function decideApproval(
    principal: Principal,
    approvalId: string,
    input: unknown,
  ): Promise<DecisionReceiptValue> {
    const validation = ApprovalDecision.safeParse(input);
    if (!validation.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send a valid operationId, fingerprint and decision.',
      );
    const parsed = validation.data;
    const approval = checkedApproval(principal, approvalId);
    if (approval.fingerprint !== parsed.fingerprint)
      throw conflict('Approval changed or not found. Refresh before deciding.');
    if (parsed.expectedRevision !== undefined && parsed.expectedRevision !== approval.updated)
      throw conflict('Approval changed since you opened it. Refresh before deciding.');
    if (['approved', 'denied'].includes(approval.status)) {
      if (approval.decision && approval.decision !== parsed.decision)
        throw conflict('This approval already has a different decision.');
      return approvalReceipt(approval, parsed.operationId, parsed.decision);
    }
    if (approval.status !== 'pending')
      throw conflict('Approval is stale, cancelled or no longer authorized.');
    const payloadHash = hash(
      'approval.decide',
      principal.account,
      approval.id,
      approval.fingerprint,
      parsed.decision,
      parsed.expectedRevision ?? null,
    );
    const pending = approvalReceipt(approval, parsed.operationId, parsed.decision);
    let claimed;
    try {
      claimed = deps.receipts.claim({
        account: principal.account,
        operationId: parsed.operationId,
        operation: 'approval.decide',
        targetId: approval.id,
        payloadHash,
        pending,
      });
    } catch (error) {
      if (error instanceof OperationIdentityConflict) throw conflict(error.message);
      throw error;
    }
    if (!claimed.created) {
      if (claimed.receipt.status === 'pending') {
        const current = checkedApproval(principal, approvalId);
        if (['approved', 'denied', 'invalidated'].includes(current.status)) {
          deps.receipts.complete(
            principal.account,
            parsed.operationId,
            'succeeded',
            approvalReceipt(current, parsed.operationId, parsed.decision),
          );
          return approvalReceipt(current, parsed.operationId, parsed.decision);
        }
        return pending;
      }
      return JSON.parse(claimed.receipt.result) as DecisionReceiptValue;
    }
    try {
      deps.decide({
        id: approval.id,
        fingerprint: approval.fingerprint,
        decision: parsed.decision,
        dwellMs: parsed.dwellMs,
        expectedRevision: parsed.expectedRevision,
      });
    } catch (error) {
      const current = deps.approval(approval.id);
      if (
        current &&
        current.status === (parsed.decision === 'allow' ? 'approved' : 'denied') &&
        current.decision === parsed.decision
      ) {
        const receipt = approvalReceipt(current, parsed.operationId, parsed.decision);
        deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', receipt);
        return receipt;
      }
      const message = error instanceof Error ? error.message : '';
      deps.receipts.complete(principal.account, parsed.operationId, 'failed', { error: message });
      if (/not found/i.test(message)) throw missing('Approval');
      if (/changed|stale|cancelled|expired|different decision|no longer authorized/i.test(message))
        throw conflict(message);
      throw new ApplicationFailure(
        'unavailable',
        message || 'The approval decision could not be applied.',
        'unknown',
      );
    }
    const current = checkedApproval(principal, approvalId);
    if (current.status === 'pending') {
      const receipt = approvalReceipt(current, parsed.operationId, parsed.decision);
      deps.receipts.complete(principal.account, parsed.operationId, 'unknown', receipt);
      return receipt;
    }
    const receipt = approvalReceipt(current, parsed.operationId, parsed.decision);
    deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', receipt);
    return receipt;
  }

  async function recheckApproval(principal: Principal, approvalId: string, input: unknown) {
    const validation = ApprovalRecheck.safeParse(input);
    if (!validation.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send a valid operationId, fingerprint and expectedRevision.',
      );
    const parsed = validation.data;
    const approval = checkedApproval(principal, approvalId);
    const payloadHash = hash(
      'approval.recheck',
      principal.account,
      approvalId,
      parsed.fingerprint,
      parsed.expectedRevision,
    );
    const prior = deps.receipts.find(principal.account, parsed.operationId);
    if (prior) {
      if (
        prior.operation !== 'approval.recheck' ||
        prior.targetId !== approvalId ||
        prior.payloadHash !== payloadHash
      )
        throw conflict('This operation identity already belongs to different input.');
      const resumable =
        ['pending', 'unknown'].includes(prior.status) &&
        approval.status === 'pending' &&
        approval.fingerprint === parsed.fingerprint &&
        approval.updated === parsed.expectedRevision &&
        (!!approval.checkError || !approval.review);
      if (!resumable) return ApprovalRecheckReceipt.parse(JSON.parse(prior.result));
    }
    if (approval.fingerprint !== parsed.fingerprint || approval.updated !== parsed.expectedRevision)
      throw conflict('Approval changed since you opened it. Refresh before checking.');
    if (approval.status !== 'pending') throw conflict('Approval is stale or already decided.');
    if (!approval.checkError && approval.review)
      throw conflict('This action already has a review. Make a separate decision.');
    const recheck = deps.recheck;
    if (!recheck) throw new ApplicationFailure('unavailable', 'Approval checks are unavailable.');
    const pending = ApprovalRecheckReceipt.parse({
      operationId: parsed.operationId,
      operation: 'approval.recheck',
      approvalId,
      status: 'pending',
      approval: approvalView(principal, approvalId),
    });
    if (!prior) {
      try {
        deps.receipts.claim({
          account: principal.account,
          operationId: parsed.operationId,
          operation: 'approval.recheck',
          targetId: approvalId,
          payloadHash,
          pending,
        });
      } catch (error) {
        if (error instanceof OperationIdentityConflict) throw conflict(error.message);
        throw error;
      }
    }
    try {
      return deps.receipts.transaction(() => {
        recheck({
          id: approvalId,
          fingerprint: parsed.fingerprint,
          expectedRevision: parsed.expectedRevision,
        });
        const current = checkedApproval(principal, approvalId);
        const result = ApprovalRecheckReceipt.parse({
          ...pending,
          status:
            current.status === 'denied'
              ? 'denied'
              : current.checkError
                ? 'held'
                : current.status === 'pending'
                  ? 'checked'
                  : 'unknown',
          approval: approvalView(principal, approvalId),
        });
        deps.receipts.complete(principal.account, parsed.operationId, 'succeeded', result);
        return result;
      });
    } catch {
      const result = ApprovalRecheckReceipt.parse({ ...pending, status: 'unknown' });
      deps.receipts.complete(principal.account, parsed.operationId, 'unknown', result);
      return result;
    }
  }

  function approvalView(principal: Principal, approvalId: string) {
    const approval = checkedApproval(principal, approvalId);
    return {
      id: approval.id,
      jobId: approval.jobId,
      generation: String(approval.generation),
      workerId: approval.workerId,
      fingerprint: approval.fingerprint,
      status: approval.status,
      decision: approval.decision ?? null,
      payload: approval.payload ?? null,
      review: approval.review ?? null,
      released: !!approval.released,
      checkError: approval.checkError ?? null,
      created: approval.created,
      updated: approval.updated,
    };
  }

  function receipt(principal: Principal, operationId: string): DecisionReceiptValue {
    const stored = deps.receipts.find(principal.account, operationId);
    if (!stored) throw missing('Operation');
    const result = JSON.parse(stored.result) as DecisionReceiptValue;
    if (stored.operation === 'run.stop') {
      if (
        stop.isInFlight(principal.account, operationId) ||
        ((stored.status === 'unknown' || stored.status === 'pending') &&
          stop.isRunInFlight(stored.targetId))
      )
        return { ...result, status: 'pending' } as DecisionReceiptValue;
      if (stored.status === 'pending')
        return { ...result, status: 'unknown' } as DecisionReceiptValue;
    }
    return result;
  }

  return {
    decideApproval,
    recheckApproval,
    stopRun,
    approvalView,
    receipt,
    isStopInFlight: stop.isInFlight,
  };
}

export type DecisionApplication = ReturnType<typeof createDecisionApplication>;
