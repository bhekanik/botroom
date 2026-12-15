import { randomUUID, createHash } from 'node:crypto';
import { originalDeadline, receiveNativeLease } from './native-leases.ts';
import { approvalPayload } from '../../workers/protocol/approvals.ts';
import { redactDeep } from '../vault/index.ts';
import {
  isConnectorWrite,
  sanitizeConnectorInventory,
  writeOutcomeUnknown,
} from '../../workers/protocol/connector-registry.ts';
import type { PageManifest } from '../pages/index.ts';
import { EVENT_CAP, NATIVE_TOOL_EVENTS, TOOL_EVENT_CAP } from './job-events.ts';
import { name, pinned, pinnedText } from './job-input.ts';
import type { AgentJob } from './job-input.ts';
import { settledReason } from './job-reasons.ts';
import { decode } from './job-records.ts';
import type { CountRow, Job, JobRow } from './job-records.ts';
import { CANCEL_PENDING, terminal } from './job-states.ts';
import type { TerminalStatus } from './job-states.ts';
import type { WorkerMessage } from './worker-protocol.ts';
import {
  sanitizeBoundary,
  sanitizeCodingHarnesses,
  sanitizeContainment,
  sanitizeEnginesInventory,
  sanitizeInstalled,
  sanitizeT3Code,
} from './worker-records.ts';
import type { SessionRow, WorkerInventory } from './worker-records.ts';
import type { Execution } from './execution.ts';
import { sanitizeLocalSkills } from '../../workers/protocol/skill-inventory.ts';

const SETTLE_REFUSED = Symbol('settle refused');

export function receive(ex: Execution, workerId: string, msg: WorkerMessage) {
  if ((['hello', 'heartbeat'] as unknown[]).includes(msg.type)) {
    if (msg.version !== undefined && msg.version !== 1)
      throw new Error('Unsupported worker protocol.');
    const input = msg.inventory;
    if (
      !input ||
      !Array.isArray(input.capabilities) ||
      input.capabilities.length > 200 ||
      input.capabilities.some((c) => typeof c !== 'string' || !name(c))
    )
      throw new Error('Invalid inventory.');
    const inventory: WorkerInventory = {
      capabilities: [...new Set(input.capabilities)],
      platform: String(input.platform || '').slice(0, 60),
      installed: sanitizeInstalled(input.installed),
      localSkills: sanitizeLocalSkills(input.localSkills),
      ...(input.containment === undefined
        ? {}
        : { containment: sanitizeContainment(input.containment) }),
      ...(sanitizeBoundary(input.boundary) ? { boundary: sanitizeBoundary(input.boundary) } : {}),
      connectors: sanitizeConnectorInventory(input.connectors),
      ...(sanitizeT3Code(input.t3Code) ? { t3Code: sanitizeT3Code(input.t3Code) } : {}),
      ...(sanitizeCodingHarnesses(input.codingHarnesses)
        ? { codingHarnesses: sanitizeCodingHarnesses(input.codingHarnesses) }
        : {}),
      ...(sanitizeEnginesInventory(input.engines)
        ? { engines: sanitizeEnginesInventory(input.engines) }
        : {}),
      slots: 1,
      resources: {
        freeMemory: Number(input.resources?.freeMemory) || 0,
        totalMemory: Number(input.resources?.totalMemory) || 0,
        cpuLoad: Number(input.resources?.cpuLoad) || 0,
      },
    };
    ex.db
      .prepare('UPDATE execution_workers SET inventory=?,seen=? WHERE id=? AND revoked=0')
      .run(JSON.stringify(inventory), ex.now(), workerId);
    const socket = ex.connections.get(workerId);
    if (socket) socket.inventoryReady = true;
    queueMicrotask(() => ex.tick());
    return;
  }
  const job = ex.job(msg.jobId);
  if (!job || job.workerId !== workerId || job.generation !== msg.generation) return;
  if (msg.type === 'native_progress' || msg.type === 'lease_ack') {
    receiveNativeLease(ex, job, msg);
    return;
  }
  if (msg.type === 'page_chunk') {
    if (job.input.kind === 'page' && job.status === 'running') ex.pageBundles.chunk(job.id, msg);
    return;
  }
  if (msg.type === 'approval_request') {
    if (
      terminal.has(job.status) ||
      job.status === 'cancelling' ||
      job.deadline <= ex.now() ||
      !ex.approvalAllowed(job)
    ) {
      if (!terminal.has(job.status)) ex.cancel(job.id);
      else ex.send(workerId, { type: 'cancel', jobId: job.id, generation: job.generation });
      return;
    }
    if (job.input.kind !== 'agent' || !name(msg.approvalId))
      throw new Error('Invalid approval operation.');
    const conflicting = (
      ex.db
        .prepare(
          "SELECT * FROM execution_jobs WHERE id<>? AND workerId IS NOT NULL AND status NOT IN ('completed','failed','cancelled','needs_review') AND json_extract(input,'$.workspaceId')=?",
        )
        .all(job.id, job.input.workspaceId) as JobRow[]
    )
      .map(decode)
      .some(
        (other) =>
          ex.sameWorkspace(job, other) &&
          (other.input.kind !== 'file' || other.input.action === 'write'),
      );
    if (conflicting) {
      ex.cancel(job.id);
      return;
    }
    const { payload, fingerprint } = approvalPayload(msg.request, {
      jobId: job.id,
      generation: job.generation,
      workspaceId: job.input.workspaceId,
      deadline: originalDeadline(ex, job),
      engine: job.input.engine,
    });
    const session = ex.db
      .prepare(
        'SELECT nativeId FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?',
      )
      .get(job.chatId, job.input.engine, job.input.workspaceId) as
      | Pick<SessionRow, 'nativeId'>
      | undefined;
    if (fingerprint !== msg.fingerprint || (session && session.nativeId !== payload.sessionId))
      throw new Error('Approval fingerprint or native session mismatch.');
    const existing = ex.approval(msg.approvalId);
    if (existing) {
      if (
        existing.jobId !== job.id ||
        existing.workerId !== workerId ||
        existing.generation !== job.generation ||
        existing.fingerprint !== fingerprint
      )
        throw new Error('Approval ID reused.');
      ex.tick();
      return;
    }
    if (
      ex.db
        .prepare(
          "SELECT 1 FROM execution_approvals WHERE jobId=? AND json_extract(payload,'$.nativeRequestId')=? AND json_extract(payload,'$.sessionId')=?",
        )
        .get(job.id, payload.nativeRequestId, payload.sessionId)
    )
      throw new Error('Native approval request ID reused.');
    if (
      (
        ex.db
          .prepare('SELECT COUNT(*) AS n FROM execution_approvals WHERE jobId=?')
          .get(job.id) as CountRow
      ).n >= 32 ||
      (
        ex.db
          .prepare("SELECT COUNT(*) AS n FROM execution_approvals WHERE status='pending'")
          .get() as CountRow
      ).n >= 100
    ) {
      ex.cancel(job.id);
      return;
    }
    ex.db
      .prepare(
        "INSERT INTO execution_approvals(id,jobId,generation,workerId,fingerprint,payload,status,checkError,created,updated) VALUES (?,?,?,?,?,?,'pending','native_check_required',?,?)",
      )
      .run(
        msg.approvalId,
        job.id,
        job.generation,
        workerId,
        fingerprint,
        JSON.stringify(payload),
        ex.now(),
        ex.now(),
      );
    ex.move(job.id, 'native_approval', 'waiting_approval', {
      received: 1,
      reason: 'Owner approval needed for one exact native action.',
      updated: ex.now(),
    });
    ex.event(job.id, 'waiting_approval', { approvalId: msg.approvalId, kind: payload.kind });
    ex.reviewNativeApproval(job, ex.approval(msg.approvalId)!);
    return;
  }
  if (msg.type === 'approval_ack') {
    const approval = ex.approval(msg.approvalId);
    if (
      !approval ||
      !['approved', 'denied'].includes(approval.status) ||
      !(['allow', 'deny'] as unknown[]).includes(msg.decision) ||
      approval.jobId !== job.id ||
      approval.fingerprint !== msg.fingerprint ||
      approval.decision !== msg.decision
    )
      return;
    ex.db
      .prepare('UPDATE execution_approvals SET acknowledged=1,updated=MAX(updated+1,?) WHERE id=?')
      .run(ex.now(), approval.id);
    if (
      job.status === 'waiting_approval' &&
      !ex.approvals(job.chatId).some((a) => a.jobId === job.id && a.status === 'pending')
    ) {
      ex.move(job.id, 'approval_answered', 'running', { reason: '', updated: ex.now() });
    }
    return;
  }
  if (msg.type === 'receipt' && msg.status === 'running') {
    ex.db.prepare('UPDATE execution_jobs SET received=1 WHERE id=?').run(job.id);
    if (terminal.has(job.status) || job.status === 'cancelling' || job.deadline <= ex.now())
      ex.send(workerId, { type: 'cancel', jobId: job.id, generation: job.generation });
    return;
  }
  if (msg.type === 'event') {
    if (terminal.has(job.status)) return;
    if (!Number.isSafeInteger(msg.sequence) || msg.sequence < 1)
      throw new Error('Invalid event sequence.');
    ex.db.prepare('UPDATE execution_jobs SET received=1 WHERE id=?').run(job.id);
    const count = (
      ex.db
        .prepare('SELECT COUNT(*) AS n FROM execution_events WHERE jobId=?')
        .get(job.id) as CountRow
    ).n;
    const payload = ex.usesSecrets(job)
      ? { withheld: 'Output of a command that uses a secret is shown when it finishes.' }
      : redactDeep(msg.payload, ex.secrets?.redactor(job.requester));
    if (
      count < EVENT_CAP ||
      ((NATIVE_TOOL_EVENTS as unknown[]).includes(msg.eventType) &&
        (
          ex.db
            .prepare(`SELECT COUNT(*) AS n FROM execution_events WHERE jobId=? AND kind=?`)
            .get(job.id, msg.eventType as string) as CountRow
        ).n < TOOL_EVENT_CAP)
    )
      ex.event(job.id, String(msg.eventType || 'progress').slice(0, 80), payload, msg.sequence);
    return;
  }
  if ((['complete', 'receipt'] as unknown[]).includes(msg.type) && terminal.has(msg.status)) {
    ex.db.prepare('UPDATE execution_jobs SET received=1 WHERE id=?').run(job.id);
    if (!terminal.has(job.status)) {
      let result = ex.redactedResult(job, msg.result),
        reported = msg.status as TerminalStatus;
      if (job.input.kind === 'page') {
        const problem =
          msg.status === 'completed'
            ? ex.pageBundles.settle(job.id, msg.result?.bundle as PageManifest)
            : (ex.pageBundles.drop(job.id), null);
        if (problem) {
          reported = 'failed';
          result = { output: '', exitCode: 1, error: problem };
        } else if (msg.status === 'completed')
          result = {
            ...result,
            pages: { files: msg.result!.bundle.files.length, bytes: msg.result!.bundle.bytes },
          };
      }
      ex.db.exec('BEGIN IMMEDIATE');
      try {
        const unanswered = ex.db
          .prepare("SELECT 1 FROM execution_approvals WHERE jobId=? AND status='pending'")
          .get(job.id);
        const write = job.input.kind === 'connector' && isConnectorWrite(job.input.operation);
        const status =
          reported === 'completed' && (job.status === 'cancelling' || unanswered)
            ? 'needs_review'
            : write && reported !== 'completed' && writeOutcomeUnknown(result)
              ? 'needs_review'
              : reported;
        if (job.input.kind === 'page' && status !== 'completed') ex.pageBundles.drop(job.id);
        if (job.input.kind === 'file' && job.input.action === 'read' && result.data !== undefined) {
          const data = Buffer.from(result.data, 'base64'),
            artifactId = randomUUID();
          const hash = createHash('sha256').update(data).digest('hex');
          ex.db
            .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
            .run(artifactId, job.id, result.name || 'download', data.length, hash, data, ex.now());
          result.artifact = {
            id: artifactId,
            name: result.name || 'download',
            bytes: data.length,
            hash,
          };
          const text = data.toString('utf8');
          if (!text.includes('\0') && Buffer.from(text, 'utf8').equals(data))
            result.output = text.slice(0, 16000);
          delete result.data;
        }
        if (
          !ex.move(job.id, 'settle', status, {
            result: JSON.stringify(result),
            reason:
              status === 'needs_review'
                ? 'Inspect the interrupted operation before retrying.'
                : job.status === 'cancelling' && job.reason !== CANCEL_PENDING
                  ? job.reason
                  : '',
            reasonCode: settledReason(status, job),
            updated: ex.now(),
          })
        )
          throw SETTLE_REFUSED;
        if (
          status === 'completed' &&
          job.input.kind === 'agent' &&
          result.sessionId &&
          result.engine === job.input.engine
        ) {
          const previous = ex.db
            .prepare(
              'SELECT model FROM execution_sessions WHERE chatId=? AND engine=? AND workspaceId=?',
            )
            .get(job.chatId, job.input.engine, job.input.workspaceId) as
            | Pick<SessionRow, 'model'>
            | undefined;
          ex.db
            .prepare(
              'INSERT INTO execution_sessions(chatId,engine,workspaceId,workerId,nativeId,model) VALUES (?,?,?,?,?,?) ON CONFLICT(chatId,engine,workspaceId) DO UPDATE SET nativeId=excluded.nativeId, workerId=excluded.workerId,model=excluded.model',
            )
            .run(
              job.chatId,
              job.input.engine,
              job.input.workspaceId,
              workerId,
              result.sessionId,
              job.input.model || previous?.model || null,
            );
        }
        if (job.input.kind === 'agent') ex.recordAgentCost(job as Job<AgentJob>, result);
        ex.event(job.id, status, { workerId, exitCode: result.exitCode });
        if (pinned(job.input) || job.mode)
          ex.access.record({
            event: 'finished',
            workerId,
            workerName: ex.access.name(workerId),
            botId: job.botId,
            chatId: job.chatId,
            jobId: job.id,
            command: pinned(job.input) ? pinnedText(job.input) : `${job.input.engine} agent`,
            decision: status,
            reason: result.error || result.reason || '',
            exitCode: result.exitCode ?? null,
          });
        if (write)
          ex.access.record({
            event: 'connector',
            workerId,
            workerName: ex.access.name(workerId),
            botId: job.botId,
            chatId: job.chatId,
            jobId: job.id,
            command: `${job.input.cli} ${job.input.operation.replace('_', ' ')} as ${job.input.account}: ${job.input.preview!.summary}`,
            decision: `connector_write_${status}`,
            reason: 'Approved connector write',
            exitCode: result.exitCode ?? null,
          });
        ex.invalidateApprovals(job.id);
        ex.db.exec('COMMIT');
      } catch (error) {
        ex.db.exec('ROLLBACK');
        if (error !== SETTLE_REFUSED) throw error;
      }
    }
    ex.send(workerId, { type: 'ack', jobId: job.id, generation: job.generation });
    ex.tick();
    return;
  }
  throw new Error('Unknown worker message.');
}
