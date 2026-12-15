import { approvalPayload, canonical } from '../../workers/protocol/approvals.ts';
import { originalDeadline } from './native-leases.ts';
import { GENERAL_EXECUTION, nativeCrossing } from '../computers/index.ts';
import { HOME_WORKSPACE } from '../access/index.ts';
import { moveStatus } from '../store/index.ts';
import type { SQLInputValue } from 'node:sqlite';
import { APPROVAL_EDGES, approvalPhase } from './approval-states.ts';
import type {
  Approval,
  ApprovalAnswer,
  ApprovalEdgeName,
  ApprovalRow,
  StoredReview,
} from './approval-states.ts';
import type { JobAuthorization, NativeReview } from './collaborators.ts';
import { digest } from './digest.ts';
import { pinnedText } from './job-input.ts';
import type { AgentJob } from './job-input.ts';
import type { Job } from './job-records.ts';
import { terminal } from './job-states.ts';
import type { Edge } from './job-states.ts';
import type { SessionRow } from './worker-records.ts';
import type { Execution } from './execution.ts';

export function approval(ex: Execution, id: unknown): Approval | null {
  const row =
    typeof id === 'string'
      ? (ex.db.prepare('SELECT * FROM execution_approvals WHERE id=?').get(id) as
          | ApprovalRow
          | undefined)
      : null;
  return row
    ? {
        ...row,
        payload: JSON.parse(row.payload),
        review: row.review ? JSON.parse(row.review) : null,
      }
    : null;
}
export function sameWorkspace(ex: Execution, job: Job, other: Job) {
  return (
    other.input.workspaceId === job.input.workspaceId &&
    (job.input.workspaceId !== HOME_WORKSPACE || other.workerId === job.workerId)
  );
}
export function nativeContext(ex: Execution, job: Job, approval: Approval) {
  const worker = ex.workers().find((w) => w.id === job.workerId);
  const session = ex.db
    .prepare('SELECT * FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?')
    .get(job.chatId, (job.input as AgentJob).engine, job.input.workspaceId) as
    | SessionRow
    | undefined;
  const { fingerprint } = approvalPayload(approval.payload, {
    jobId: job.id,
    generation: job.generation,
    workspaceId: job.input.workspaceId,
    deadline: originalDeadline(ex, job),
    engine: job.input.engine,
  });
  if (
    !worker ||
    worker.id !== approval.workerId ||
    job.generation !== approval.generation ||
    fingerprint !== approval.fingerprint ||
    (session &&
      (session.nativeId !== approval.payload.sessionId || session.workerId !== worker.id)) ||
    ex.access.account(worker.id) !== job.requester ||
    (ex.policy?.owns && !ex.policy.owns(job.requester, job.botId)) ||
    terminal.has(job.status) ||
    job.status === 'cancelling' ||
    job.deadline <= ex.now() ||
    !ex.approvalAllowed(job)
  ) {
    throw new Error('Native action context changed or expired.');
  }
  const chat = ex.policy?.store.chat(job.chatId);
  const principals = [
    ...new Set([...(chat?.lineage || []), job.botId, ...(JSON.parse(job.principals) as string[])]),
  ];
  const level =
    job.mode === 'full' && worker.access === 'full'
      ? 'full'
      : ['full', 'ask'].includes(job.mode) && worker.access === 'off'
        ? 'off'
        : 'ask';
  const accessRevision =
    (
      ex.db
        .prepare(
          "SELECT MAX(id) AS revision FROM computer_audit WHERE workerId=? AND event='access'",
        )
        .get(worker.id) as { revision: number | null }
    ).revision ?? 0;
  const context = digest(
    canonical({
      fingerprint,
      requester: job.requester,
      principals,
      mode: job.mode,
      level,
      chatId: job.chatId,
      botId: job.botId,
      input: job.input,
      requirements: job.requirements,
      labels: job.labels,
      untrusted: job.untrusted,
      workItem: job.workItem,
      unattended: job.unattended,
      policyRevision: ex.policy?.revision ?? null,
      accessRevision,
      worker: {
        id: worker.id,
        account: worker.account,
        access: worker.access,
        revoked: worker.revoked,
        capabilities: worker.capabilities,
        inventory: worker.inventory.capabilities,
        bots: worker.botIds,
      },
      session: session ? { nativeId: session.nativeId, workerId: session.workerId } : null,
      capabilities: (ex.policy?.capabilitiesFor(job.requester, job.botId) ?? []).map(
        ({ lastUsedAt, ...capability }) => capability,
      ),
    }),
  );
  return { worker, principals, level, context };
}
export function moveApproval(
  ex: Execution,
  id: string,
  event: ApprovalEdgeName,
  to: string,
  set = '',
  args: SQLInputValue[] = [],
  where = '',
) {
  const edge: Edge = APPROVAL_EDGES[event];
  if (!edge || !edge.to.includes(to)) throw new Error(`Unknown approval edge ${event} to ${to}.`);
  return (
    moveStatus(ex.db, 'execution_approvals', edge.from, to, {
      set: `${set ? `${set},` : ''}updated=MAX(updated+1,?)`,
      values: [...args, ex.now()],
      where: `id=?${where}`,
      args: [id],
    }) > 0
  );
}
export function holdNativeApproval(ex: Execution, id: string, code = 'native_check_failed') {
  ex.moveApproval(
    id,
    'hold',
    'pending',
    'decision=NULL,review=NULL,checkError=?',
    [code],
    " AND (released=0 OR (status='pending' AND checkError IS NOT NULL))",
  );
  return ex.approval(id);
}
export function reviewNativeApproval(
  ex: Execution,
  job: Job,
  approval: Approval,
  { checkOnly = false } = {},
) {
  ex.db.exec('SAVEPOINT native_approval_check');
  try {
    const { worker, principals, level, context } = ex.nativeContext(job, approval);
    const review: NativeReview | null | undefined = ex.policy
      ? ex.policy.decideNativeAction(approval.payload, principals, level, {
          botId: job.botId,
          job,
          checkOnly,
        })
      : { decision: 'ask', reason: 'No policy engine.' };
    if (
      !review ||
      !['allow', 'ask', 'deny'].includes(review.decision) ||
      typeof review.reason !== 'string' ||
      review.checkError
    )
      throw new Error('Required native check failed.');
    const stored: StoredReview = {
      decision: review.decision,
      reason: review.reason,
      flagged: review.flagged ?? [],
      command: review.command ?? null,
      level,
      ruleId: review.ruleId ?? null,
      computer: { boundary: 'native' },
      context,
      ...(checkOnly ? { ownerDecisionRequired: true } : {}),
      ...(review.capabilityId ? { capabilityId: review.capabilityId } : {}),
    };
    const decision =
      review.decision === 'deny'
        ? 'deny'
        : !checkOnly && review.decision === 'allow'
          ? 'allow'
          : null;
    ex.access.record({
      event: checkOnly ? 'check' : 'decision',
      workerId: job.workerId,
      workerName: worker.name,
      botId: job.botId,
      chatId: job.chatId,
      jobId: job.id,
      command: stored.command,
      reason: review.reason,
      decision: decision === 'allow' ? 'allowed' : decision === 'deny' ? 'denied' : 'asked',
      actor: 'auto-review',
    });
    ex.moveApproval(
      approval.id,
      'review',
      decision === 'allow' ? 'approved' : decision === 'deny' ? 'denied' : 'pending',
      'review=?,checkError=NULL,decision=?',
      [JSON.stringify(stored), decision],
    );
    if (decision)
      ex.event(job.id, 'approval_decided', {
        approvalId: approval.id,
        decision,
        by: 'auto-review',
      });
    ex.db.exec('RELEASE native_approval_check');
    if (!checkOnly && decision) queueMicrotask(() => ex.tick());
    return ex.approval(approval.id);
  } catch {
    ex.db.exec('ROLLBACK TO native_approval_check; RELEASE native_approval_check');
    return ex.holdNativeApproval(approval.id);
  }
}
export function recheckApproval(
  ex: Execution,
  { id, fingerprint, expectedRevision }: ApprovalAnswer,
) {
  const approval = ex.approval(id);
  if (!approval || approval.fingerprint !== fingerprint || approval.updated !== expectedRevision)
    throw new Error('Approval changed. Refresh before checking.');
  if (approval.status !== 'pending') throw new Error('Approval is stale or already decided.');
  if (approvalPhase(approval).review === 'checked')
    throw new Error('Approval already checked. Make a separate decision.');
  const job = ex.job(approval.jobId);
  if (!job) return ex.holdNativeApproval(id);
  return ex.reviewNativeApproval(job, approval, { checkOnly: true });
}
export function auditShell(ex: Execution, job: Job, authorization: JobAuthorization) {
  const words = {
    approved: 'approved',
    denied: 'denied',
    expired: 'expired',
    cancelled: 'cancelled',
    invalidated: 'denied',
  };
  const decision =
    authorization.decision === 'ask'
      ? 'asked'
      : authorization.decision === 'allow'
        ? authorization.cardStatus === 'approved'
          ? 'approved'
          : 'allowed'
        : Object.hasOwn(words, authorization.cardStatus ?? '')
          ? words[authorization.cardStatus as keyof typeof words]
          : 'denied';
  ex.access.recordOnce({
    event: 'decision',
    workerId: job.input.workerId,
    workerName: ex.access.name(job.input.workerId),
    botId: job.botId,
    chatId: job.chatId,
    jobId: job.id,
    command: pinnedText(job.input),
    decision,
    reason: authorization.reason || '',
    actor:
      ['approved', 'denied', 'expired'].includes(decision) && authorization.cardStatus
        ? decision === 'expired'
          ? 'botroom'
          : 'owner'
        : 'botroom',
  });
}
export function approvals(ex: Execution, chatId?: string | null): Approval[] {
  const rows = ex.db
    .prepare(
      `SELECT a.* FROM execution_approvals a JOIN execution_jobs j ON j.id=a.jobId WHERE a.status='pending' ${chatId ? 'AND j.chatId=?' : ''} ORDER BY a.created DESC,a.rowid DESC`,
    )
    .all(...(chatId ? [chatId] : [])) as ApprovalRow[];
  const history = ex.db
    .prepare(
      `SELECT a.* FROM execution_approvals a JOIN execution_jobs j ON j.id=a.jobId WHERE a.status!='pending' ${chatId ? 'AND j.chatId=?' : ''} ORDER BY a.created DESC,a.rowid DESC LIMIT 100`,
    )
    .all(...(chatId ? [chatId] : [])) as ApprovalRow[];
  return [...rows, ...history].map((row) => ({
    ...row,
    payload: JSON.parse(row.payload),
    review: row.review ? JSON.parse(row.review) : null,
  }));
}
export function approvalAllowed(ex: Execution, job: Job) {
  if (ex.policy && ex.policy.authorizeJob(job).decision !== 'allow') return false;
  const worker = ex.workers().find((w) => w.id === job.workerId);
  const principals = JSON.parse(job.principals) as string[];
  if (!principals.length) principals.push(job.botId);
  if (['full', 'ask'].includes(job.mode))
    return (
      !!worker &&
      !worker.revoked &&
      worker.access !== 'off' &&
      !!worker.inventory.capabilities?.includes(GENERAL_EXECUTION) &&
      job.requirements.every(
        (c) => ex.granted(worker, c, job) && worker.inventory.capabilities?.includes(c),
      ) &&
      (worker.botIds.includes('*') || principals.every((id) => worker.botIds.includes(id)))
    );
  return (
    worker &&
    !worker.revoked &&
    worker.capabilities.includes('approval:native') &&
    worker.inventory.capabilities?.includes('approval:native') &&
    job.requirements.every(
      (c) => worker.capabilities.includes(c) && worker.inventory.capabilities?.includes(c),
    ) &&
    (worker.botIds.includes('*') || principals.every((id) => worker.botIds.includes(id)))
  );
}
export function invalidateApprovals(ex: Execution, jobId: string) {
  moveStatus(ex.db, 'execution_approvals', APPROVAL_EDGES.invalidate_job.from, 'invalidated', {
    set: 'updated=MAX(updated+1,?)',
    values: [ex.now()],
    where: "jobId=? AND (status='pending' OR acknowledged=0)",
    args: [jobId],
  });
}
export function decideApproval(
  ex: Execution,
  {
    id,
    fingerprint,
    decision,
    dwellMs,
    expectedRevision,
  }: ApprovalAnswer & { decision: string; dwellMs?: unknown },
): Approval {
  if (!['allow', 'deny'].includes(decision))
    throw new Error('Choose allow or deny for this exact action.');
  const approval = ex.approval(id);
  const job = approval && ex.job(approval.jobId);
  if (!approval || approval.fingerprint !== fingerprint)
    throw new Error('Approval changed or not found. Refresh before deciding.');
  if (['approved', 'denied'].includes(approval.status) && approval.decision === decision)
    return approval;
  if (
    !job ||
    terminal.has(job.status) ||
    job.status === 'cancelling' ||
    job.deadline <= ex.now() ||
    !ex.approvalAllowed(job) ||
    approval.status === 'invalidated'
  ) {
    if (job && !terminal.has(job.status)) ex.cancel(job.id);
    throw new Error('Approval is stale, cancelled or no longer authorized.');
  }
  if (approval.status !== 'pending') {
    if (approval.decision !== decision)
      throw new Error('This approval already has a different decision.');
    return approval;
  }
  if (decision === 'allow') {
    if (approvalPhase(approval).review !== 'checked')
      throw new Error('Native check failed. Try again before deciding.');
    if (approval.review!.ownerDecisionRequired && expectedRevision !== approval.updated)
      throw new Error('Approval changed since review. Refresh before deciding.');
    try {
      if (ex.nativeContext(job, approval).context !== approval.review!.context)
        throw new Error('Native action context changed.');
    } catch {
      ex.holdNativeApproval(id);
      throw new Error('Native action context changed. Try again before deciding.');
    }
  }
  if (decision === 'allow')
    ex.db
      .prepare(
        "UPDATE execution_approvals SET checkError='native_check_required',updated=MAX(updated+1,?) WHERE id=? AND status='pending'",
      )
      .run(ex.now(), id);
  ex.db.exec('SAVEPOINT native_owner_decision');
  try {
    if (decision === 'allow' && approval.review?.capabilityId) {
      const refused = ex.policy!.recordCrossing(job, nativeCrossing(approval.payload), {
        capabilityId: approval.review.capabilityId,
        reason: approval.review.reason,
      });
      if (refused) throw new Error(refused);
    }
    ex.access.record({
      event: 'decision',
      workerId: job.workerId,
      workerName: ex.access.name(job.workerId),
      botId: job.botId,
      chatId: job.chatId,
      jobId: job.id,
      command: approval.review?.command ?? null,
      decision: decision === 'allow' ? 'approved' : 'denied',
      reason: 'Owner decision',
      actor: 'owner',
    });
    ex.moveApproval(
      id,
      'owner_decision',
      decision === 'allow' ? 'approved' : 'denied',
      'decision=?,checkError=NULL',
      [decision],
    );
    ex.event(job.id, 'approval_decided', { approvalId: id, decision });
    ex.policy?.recordDwell?.(`approval:${id}`, dwellMs);
    ex.db.exec('RELEASE native_owner_decision');
  } catch (error) {
    ex.db.exec('ROLLBACK TO native_owner_decision; RELEASE native_owner_decision');
    if (decision === 'allow') ex.holdNativeApproval(id);
    if (decision === 'deny')
      ex.moveApproval(id, 'owner_decision', 'denied', "decision='deny',checkError=NULL");
    else throw error;
  }
  ex.tick();
  return ex.approval(id)!;
}
