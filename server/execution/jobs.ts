import { randomUUID } from 'node:crypto';
import { captureNativeAuthority } from './native-leases.ts';
import { required, HOME_WORKSPACE, WORKSPACE_OWNER } from '../access/index.ts';
import { secretRefs, redactDeep } from '../vault/index.ts';
import { GENERAL_EXECUTION } from '../computers/index.ts';
import { PERSON_DELETES } from '../../workers/protocol/connector-creates.ts';
import { SYSTEM_BOT, SYSTEM_CHAT } from '../connectors/index.ts';
import {
  BROWSER_TABS_CAPABILITY,
  BROWSER_TABS_METADATA_CAPABILITY,
} from '../../workers/protocol/browser-tabs.ts';
import { isConnectorWrite } from '../../workers/protocol/connector-registry.ts';
import { T3_CODE_CAPABILITY } from '../../workers/protocol/t3-code.ts';
import type { SQLInputValue } from 'node:sqlite';
import type { JobAuthorization } from './collaborators.ts';
import { commandRequiresAuth, name, pinned, pinnedText, validateJob } from './job-input.ts';
import type { AgentJob, JobRequest } from './job-input.ts';
import { decode, jobLabels, safeUsage } from './job-records.ts';
import type {
  CountRow,
  Job,
  JobResult,
  JobRow,
  JobSubmission,
  ReportedResult,
} from './job-records.ts';
import { CANCEL_PENDING, JOB_EDGES, terminal } from './job-states.ts';
import type { JobEdge, JobEdgeName } from './job-states.ts';
import type { SessionRow } from './worker-records.ts';
import type { Execution } from './execution.ts';

export function recordAgentCost(ex: Execution, job: Job<AgentJob>, result: JobResult) {
  if (!ex.costs) return;
  const engine = job.input.engine;
  try {
    ex.costs.record({
      id: `native:${job.id}`,
      account: job.requester ?? WORKSPACE_OWNER,
      botId: job.botId,
      chatId: job.chatId,
      runId: ex.runOfJob?.(job) ?? null,
      source: 'native_agent',
      kind: 'native_session',
      resource: `${engine}/${result.model || job.input.model || 'default'}`,
      quantity: result.usage ?? {},
      amountMicros: null,
      pricing: 'included_in_subscription',
      meta: { engine, usageReported: !!result.usage },
    });
  } catch (error) {
    ex.costFault?.(error);
  }
}
export function redactedResult(
  ex: Execution,
  job: Job,
  value: ReportedResult | null | undefined,
): JobResult {
  const redact = ex.secrets?.redactor(job.requester);
  if (!redact) return ex.safeResult(value);
  const clean = redactDeep(value, redact) as ReportedResult | null | undefined;
  if (typeof clean?.data === 'string') {
    const bytes = Buffer.from(clean.data, 'base64'),
      text = bytes.toString('utf8');
    if (Buffer.from(text, 'utf8').equals(bytes) && redact(text) !== text)
      clean.data = Buffer.from(redact(text), 'utf8').toString('base64');
  }
  const result = ex.safeResult(clean);
  if (result.truncated || result.output.length >= 64000)
    result.output = redact.trimTail(result.output);
  return result;
}
export function safeResult(ex: Execution, value: ReportedResult | null | undefined): JobResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { output: '' };
  return {
    output: typeof value.output === 'string' ? value.output.slice(0, 64000) : '',
    ...(Number.isInteger(value.exitCode) ? { exitCode: value.exitCode } : {}),
    ...(typeof value.error === 'string' ? { error: value.error.slice(0, 1000) } : {}),
    ...(typeof value.reason === 'string' ? { reason: value.reason.slice(0, 300) } : {}),
    ...(value.truncated === true ? { truncated: true } : {}),
    ...(value.eventsTruncated === true ? { eventsTruncated: true } : {}),
    ...(Number.isSafeInteger(value.permissionDenials) && value.permissionDenials >= 0
      ? { permissionDenials: value.permissionDenials }
      : {}),
    ...(typeof value.sessionId === 'string' && value.sessionId.length <= 200
      ? { sessionId: value.sessionId }
      : {}),
    ...(['codex', 'claude'].includes(value.engine) ? { engine: value.engine } : {}),
    ...(safeUsage(value.usage) ? { usage: safeUsage(value.usage)! } : {}),
    ...(typeof value.model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/.test(value.model)
      ? { model: value.model }
      : {}),
    ...(typeof value.name === 'string'
      ? { name: value.name.replace(/[/\\\r\n\0]/g, '_').slice(0, 200) }
      : {}),
    ...(typeof value.data === 'string' &&
    value.data.length <= 350000 &&
    Buffer.from(value.data, 'base64').length <= 262144
      ? { data: value.data, encoding: 'base64' }
      : {}),
    ...(Array.isArray(value.entries)
      ? {
          entries: value.entries
            .slice(0, 100)
            .filter(
              (entry: unknown): entry is { name?: unknown; type?: unknown } =>
                !!entry && typeof entry === 'object',
            )
            .map((entry) => ({
              name: String(entry.name || '').slice(0, 200),
              type: String(entry.type || '').slice(0, 30),
            })),
        }
      : {}),
  };
}
export function resetSession(
  ex: Execution,
  {
    chatId,
    engine,
    workspaceId,
    confirmed,
  }: { chatId: string; engine: string; workspaceId: unknown; confirmed?: unknown },
) {
  if (confirmed !== true || !['codex', 'claude'].includes(engine) || !name(workspaceId))
    throw new Error('Confirm starting a fresh native session for this engine and workspace.');
  if (
    ex.db
      .prepare(
        "SELECT 1 FROM execution_jobs WHERE chatId=? AND json_extract(input,'$.engine')=? AND status NOT IN ('completed','failed','cancelled','needs_review')",
      )
      .get(chatId, engine)
  )
    throw new Error('Stop or settle the active native job before resetting its session.');
  ex.db
    .prepare('DELETE FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?')
    .run(chatId, engine, workspaceId);
  return {
    reset: true,
    notice:
      'Future work starts a fresh native context. Existing Botroom history and worker-native history are preserved.',
  };
}
export function submit(
  ex: Execution,
  input: JobRequest,
  {
    botId,
    chatId,
    requestId,
    authorizingBotIds = [botId],
    deadline,
    todoOperationId,
    account = WORKSPACE_OWNER,
    untrusted = false,
    unattended = false,
    labels = null,
    workItem = null,
    direct = false,
  }: JobSubmission,
): Job {
  const spec = validateJob(input);
  if (typeof account !== 'string' || !account) throw new Error('Job needs the requesting account.');
  const system = chatId === SYSTEM_CHAT;
  if (
    system &&
    (botId !== SYSTEM_BOT ||
      spec.kind !== 'connector' ||
      (isConnectorWrite(spec.operation) &&
        !(PERSON_DELETES as readonly string[]).includes(spec.operation)))
  )
    throw new Error('The system lane runs only connector reads and the person’s own deletions.');
  const connectorRead =
    (spec.kind === 'connector' && !isConnectorWrite(spec.operation)) ||
    (todoOperationId !== undefined && spec.kind === 'command' && spec.command === 'ms-todo');
  if (!connectorRead && ex.initiativeChat?.(chatId))
    throw new Error('An initiative run cannot queue a job. Nothing was queued.');
  if (todoOperationId !== undefined) {
    const authority = ex.todoAuthority?.(todoOperationId, { botId, chatId });
    if (
      authority?.decision !== 'allow' ||
      spec.kind !== 'command' ||
      spec.command !== 'ms-todo' ||
      spec.workspaceId !== 'personal' ||
      !spec.requiresAuth
    )
      throw new Error('To Do operation context is missing, revoked or does not match this job.');
    deadline = Math.min(Number.isFinite(deadline) ? deadline! : Infinity, authority.deadline);
    authorizingBotIds = [...new Set([...authorizingBotIds, ...authority.principals])];
  }
  if (ex.policy && !system) {
    const chat = ex.policy.store.chat(chatId);
    if (chat.botId !== botId) throw new Error('Job bot does not own this conversation.');
    authorizingBotIds = [...new Set([...chat.lineage, botId, ...authorizingBotIds])];
  }
  required(botId, 'Bot ID', 160);
  required(chatId, 'Chat ID', 160);
  required(requestId, 'Request ID', 200);
  if (
    !Array.isArray(authorizingBotIds) ||
    !authorizingBotIds.includes(botId) ||
    authorizingBotIds.some((id) => typeof id !== 'string' || !name(id))
  )
    throw new Error('Invalid bot authority.');
  const requestKey = `${chatId}:${requestId}`;
  const prior = ex.db.prepare('SELECT * FROM execution_jobs WHERE requestKey=?').get(requestKey) as
    | JobRow
    | undefined;
  if (prior) {
    const binding = ex.db
      .prepare('SELECT operationId FROM execution_todo_jobs WHERE jobId=?')
      .get(prior.id) as { operationId: string } | undefined;
    if (binding?.operationId !== todoOperationId)
      throw new Error('Request authority context changed.');
    if (
      prior.botId !== botId ||
      prior.input !== JSON.stringify(spec) ||
      prior.principals !== JSON.stringify(authorizingBotIds) ||
      prior.requester !== account
    )
      throw new Error('Request ID already belongs to a different operation.');
    return decode(prior);
  }
  if (
    (
      ex.db
        .prepare(
          "SELECT COUNT(*) AS n FROM execution_jobs WHERE status NOT IN ('completed','failed','cancelled','needs_review')",
        )
        .get() as CountRow
    ).n >= 100
  )
    throw new Error('Job queue is full.');
  for (const id of spec.dependsOn || []) {
    const dependency = ex.job(id);
    if (!dependency || dependency.botId !== botId || dependency.chatId !== chatId)
      throw new Error('Dependencies must refer to existing work in this bot conversation.');
  }
  if (
    spec.kind === 'agent' &&
    ex.db
      .prepare(
        "SELECT 1 FROM execution_jobs WHERE chatId=? AND status NOT IN ('completed','failed','cancelled','needs_review') AND json_extract(input,'$.engine')=?",
      )
      .get(chatId, spec.engine)
  )
    throw new Error('This chat already has an active session for that engine.');
  if (spec.kind === 'agent') {
    const session = ex.db
      .prepare(
        'SELECT s.*,w.revoked FROM execution_sessions s JOIN execution_workers w ON w.id=s.workerId WHERE s.chatId=? AND s.engine=? AND s.workspaceId=?',
      )
      .get(chatId, spec.engine, spec.workspaceId) as (SessionRow & { revoked: number }) | undefined;
    if (session?.revoked)
      throw new Error(
        'Native session belongs to a revoked worker. Use the owner-only Fresh native session control before starting again. History is not silently migrated.',
      );
    if (session && spec.model && spec.model !== session.model)
      throw new Error('A native model change requires an owner-confirmed fresh native session.');
  }
  if (spec.kind === 'shell' && secretRefs(spec.command).length) {
    if (!ex.secrets) throw new Error('The vault isn’t available, so a command can’t use a secret.');
    ex.secrets.check(spec.command, { account, botId });
  }
  if (spec.workerId && ex.access.account(spec.workerId) !== account)
    throw new Error('No computer with that ID is available to you.');
  if (pinned(spec) && ex.access.level(spec.workerId) === 'off')
    throw new Error(
      'General execution is off for that computer. Its owner can change it in Settings → Computers.',
    );
  const requirements =
    spec.kind === 'connector'
      ? [`tool:${spec.cli}`]
      : spec.kind === 'browser_tabs'
        ? [BROWSER_TABS_CAPABILITY]
        : spec.kind === 't3_code'
          ? [T3_CODE_CAPABILITY]
          : pinned(spec)
            ? [GENERAL_EXECUTION]
            : [
                spec.workspaceId === HOME_WORKSPACE
                  ? GENERAL_EXECUTION
                  : `workspace:${spec.workspaceId}`,
                spec.kind === 'agent'
                  ? `engine:${spec.engine}`
                  : spec.kind === 'file'
                    ? `file:${spec.action}`
                    : `tool:${spec.command}`,
              ];
  if (spec.kind === 'browser_tabs' && spec.mode)
    requirements.push(BROWSER_TABS_METADATA_CAPABILITY);
  if (
    spec.kind === 'agent' ||
    (spec.kind === 'command' && (spec.requiresAuth || commandRequiresAuth(spec.command)))
  )
    requirements.push(`auth:${spec.engine || spec.command}`);
  const id = randomUUID();
  const now = ex.now();
  const own = !ex.db.isTransaction;
  if (own) ex.db.exec('BEGIN IMMEDIATE');
  try {
    ex.db
      .prepare(
        'INSERT INTO execution_jobs(id,requestKey,botId,chatId,input,requirements,status,reason,deadline,created,updated,principals,requester,untrusted,unattended,labels,workItem,direct) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        requestKey,
        botId,
        chatId,
        JSON.stringify(spec),
        JSON.stringify(requirements),
        'queued',
        '',
        Math.min(now + ex.maxJobMs, Number.isFinite(deadline) ? deadline! : Infinity),
        now,
        now,
        JSON.stringify(authorizingBotIds),
        account,
        untrusted === true ? 1 : 0,
        unattended === true ? 1 : 0,
        jobLabels(labels),
        typeof workItem === 'string' && workItem ? workItem : null,
        direct === true ? 1 : 0,
      );
    if (todoOperationId !== undefined)
      ex.db.prepare('INSERT INTO execution_todo_jobs VALUES (?,?)').run(id, todoOperationId);
    ex.bindWork?.(id);
    captureNativeAuthority(ex, ex.job(id)!);
    ex.event(id, 'queued', { capabilities: requirements });
    if (own) ex.db.exec('COMMIT');
  } catch (error) {
    if (own) ex.db.exec('ROLLBACK');
    throw error;
  }
  ex.tick();
  return ex.job(id)!;
}
export function authorize(ex: Execution, job: Job): JobAuthorization | undefined {
  if (ex.workCurrent?.(job.id) === false)
    return {
      decision: 'deny',
      code: 'work_item_paused',
      reason: 'This work item paused before dispatch.',
    };
  return job.chatId === SYSTEM_CHAT ? { decision: 'allow' } : ex.policy?.authorizeJob(job);
}
export function forgetSystemJobs(ex: Execution) {
  const ids = (
    ex.db
      .prepare(
        "SELECT id FROM execution_jobs WHERE chatId=? AND status IN ('completed','failed','cancelled','needs_review')",
      )
      .all(SYSTEM_CHAT) as Pick<JobRow, 'id'>[]
  ).map((row) => row.id);
  for (const id of ids) {
    if (ex.waiters.has(id)) continue;
    ex.db.prepare('DELETE FROM execution_events WHERE jobId=?').run(id);
    ex.db.prepare('DELETE FROM execution_jobs WHERE id=?').run(id);
  }
}
export function move(
  ex: Execution,
  id: string,
  event: JobEdgeName,
  to: string,
  columns: Record<string, SQLInputValue> = {},
) {
  const edge: JobEdge = JOB_EDGES[event];
  if (!edge || !edge.to.includes(to)) throw new Error(`Unknown job edge ${event} to ${to}.`);
  const names = Object.keys(columns);
  const statuses = edge.unsettled ? [...terminal] : edge.from;
  return (
    ex.db
      .prepare(
        `UPDATE execution_jobs SET status=?${names.map((column) => `,${column}=?`).join('')} WHERE id=? AND status ${edge.unsettled ? 'NOT IN' : 'IN'} (${statuses.map(() => '?').join(',')})${edge.unassigned ? ' AND workerId IS NULL' : ''}`,
      )
      .run(to, ...names.map((column) => columns[column]!), id, ...statuses).changes > 0
  );
}
export function job(ex: Execution, id: unknown): Job | null | undefined {
  if (typeof id !== 'string') return null;
  return decode(
    ex.db.prepare('SELECT * FROM execution_jobs WHERE id=?').get(id) as JobRow | undefined,
  );
}
export function jobs(ex: Execution, chatId?: string | null, { includeActive = false } = {}) {
  const recent = (
    ex.db
      .prepare(
        `SELECT * FROM execution_jobs ${chatId ? 'WHERE chatId=?' : ''} ORDER BY created DESC,id DESC LIMIT 100`,
      )
      .all(...(chatId ? [chatId] : [])) as JobRow[]
  ).map(decode);
  if (!includeActive) return recent;
  const review = (
    ex.db
      .prepare(
        `SELECT * FROM execution_jobs WHERE status='needs_review' ${chatId ? 'AND chatId=?' : ''} ORDER BY created,id`,
      )
      .all(...(chatId ? [chatId] : [])) as JobRow[]
  ).map(decode);
  return [
    ...new Map(
      [...ex.activeJobs(chatId), ...review, ...recent].map((job) => [job.id, job]),
    ).values(),
  ];
}
export function activeJobs(ex: Execution, chatId?: string | null) {
  return (
    ex.db
      .prepare(
        `SELECT * FROM execution_jobs WHERE status NOT IN ('completed','failed','cancelled','needs_review') ${chatId ? 'AND chatId=?' : ''} ORDER BY created,id`,
      )
      .all(...(chatId ? [chatId] : [])) as JobRow[]
  ).map(decode);
}
export function todoAllowed(ex: Execution, job: Job) {
  const binding = ex.db
    .prepare('SELECT operationId FROM execution_todo_jobs WHERE jobId=?')
    .get(job.id) as { operationId: string } | undefined;
  return !binding || ex.todoAuthority?.(binding.operationId, job)?.decision === 'allow';
}
export function usesSecrets(ex: Execution, job: Job) {
  return job.input.kind === 'shell' && job.input.command.includes('{{secret:');
}
export function cancel(
  ex: Execution,
  id: string,
  code?: string,
  { unsent = false, reasonCode = 'cancelled' } = {},
) {
  const job = ex.job(id);
  if (!job) throw new Error('Job not found.');
  if (terminal.has(job.status)) return job;
  const assigned = !!job.workerId && !unsent;
  const stored = job.status === 'cancelling' && job.reasonCode ? job.reasonCode : reasonCode;
  ex.invalidateApprovals(id);
  ex.policy?.cancelJob(id);
  const moved = assigned
    ? ex.move(id, 'cancel_assigned', 'cancelling', {
        reason: CANCEL_PENDING,
        reasonCode: stored,
        updated: ex.now(),
        dispatchedAt: ex.now(),
      })
    : ex.move(id, 'cancel_unassigned', 'cancelled', {
        reason: '',
        reasonCode: stored,
        updated: ex.now(),
      });
  if (!moved) return ex.job(id);
  ex.event(id, assigned ? 'cancelling' : 'cancelled', code ? { code } : {});
  ex.pageBundles.drop(id);
  if (pinned(job.input) && !ex.access.decided(id, ['denied', 'expired']))
    ex.access.recordOnce({
      event: 'decision',
      workerId: job.input.workerId,
      workerName: ex.access.name(job.input.workerId),
      botId: job.botId,
      chatId: job.chatId,
      jobId: id,
      command: pinnedText(job.input),
      decision: 'cancelled',
      reason: assigned
        ? 'Stop requested; the process tree is signalled.'
        : 'Cancelled before it started.',
    });
  if (assigned) ex.send(job.workerId, { type: 'cancel', jobId: id, generation: job.generation });
  return ex.job(id);
}
export function cancelChat(ex: Execution, chatId: string) {
  for (const job of ex.activeJobs(chatId)) ex.cancel(job.id);
}
export async function wait(ex: Execution, id: string, milliseconds = 45000) {
  const end = Date.now() + milliseconds;
  ex.waiters.set(id, (ex.waiters.get(id) ?? 0) + 1);
  try {
    while (!ex.closed) {
      const job = ex.job(id);
      if (
        !job ||
        terminal.has(job.status) ||
        ['waiting_approval', 'waiting_dependency'].includes(job.status) ||
        Date.now() >= end
      )
        return job;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return ex.job(id);
  } finally {
    const remaining = ex.waiters.get(id)! - 1;
    if (remaining) ex.waiters.set(id, remaining);
    else ex.waiters.delete(id);
  }
}
