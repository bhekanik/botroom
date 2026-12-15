export { receive } from './worker-messages.ts';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { required, WORKSPACE_OWNER } from '../access/index.ts';
import { ACCESS_LEVELS, GENERAL_EXECUTION } from '../computers/index.ts';
import { digest } from './digest.ts';
import { name, pinned, pinnedText } from './job-input.ts';
import type { JobRow } from './job-records.ts';
import { JOB_EDGES } from './job-states.ts';
import { connectionEvent } from './worker-protocol.ts';
import type { CoordinatorMessage, WorkerMessage, WorkerSocket } from './worker-protocol.ts';
import { enrollmentAdmits, workerAdmits } from './worker-records.ts';
import type {
  EnrollmentRow,
  FileGrant,
  WorkerRecord,
  WorkerRow,
  WorkerInventory,
} from './worker-records.ts';
import type { Execution } from './execution.ts';

export function createEnrollment(
  ex: Execution,
  {
    capabilities,
    botIds,
    access = 'ask',
    account = WORKSPACE_OWNER,
  }: { capabilities: unknown; botIds: unknown; access?: string; account?: string },
) {
  if (!(ACCESS_LEVELS as readonly unknown[]).includes(access))
    throw new Error('Choose Full access, Ask every time or Off.');
  if (
    !Array.isArray(capabilities) ||
    (!capabilities.length && access === 'off') ||
    capabilities.length > 100 ||
    capabilities.some((c) => typeof c !== 'string' || !name(c))
  )
    throw new Error('Specify the worker capability allowlist.');
  if (
    !Array.isArray(botIds) ||
    !botIds.length ||
    botIds.length > 32 ||
    botIds.some((id) => typeof id !== 'string' || (!name(id) && id !== '*'))
  )
    throw new Error('Choose bots allowed to use this trusted worker.');
  const code = randomBytes(24).toString('base64url');
  const expires = ex.now() + 10 * 60_000;
  ex.db
    .prepare('INSERT INTO execution_enrollments(hash,capabilities,bots,expires) VALUES (?,?,?,?)')
    .run(
      digest(code),
      JSON.stringify([...new Set(capabilities)]),
      JSON.stringify([...new Set(botIds)]),
      expires,
    );
  ex.access.enrolling(digest(code), { account, access });
  const id = ex.enrollments.begin(
    digest(code),
    account,
    { access, capabilities: [...new Set(capabilities as string[])] },
    expires,
    ex.now(),
  );
  return {
    id,
    code,
    expires,
    access,
    notice:
      'Trusted-host access: configured commands run as the worker account and may access its existing credentials. Keep this code private.',
  };
}
export function enroll(ex: Execution, { code, name: workerName }: { code: string; name: string }) {
  required(code, 'Enrollment code', 100);
  required(workerName, 'Worker name', 80);
  const entry = ex.db
    .prepare('SELECT * FROM execution_enrollments WHERE hash = ?')
    .get(digest(code)) as EnrollmentRow | undefined;
  if (!enrollmentAdmits(entry, ex.now()))
    throw new Error('Enrollment code is invalid, expired or already used.');
  const workerId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  ex.db.exec('BEGIN IMMEDIATE');
  try {
    const consumed = ex.db
      .prepare('DELETE FROM execution_enrollments WHERE hash = ? AND expires > ?')
      .run(digest(code), ex.now());
    if (!consumed.changes) throw new Error('Enrollment code already used.');
    ex.db
      .prepare(
        'INSERT INTO execution_workers(id,name,tokenHash,capabilities,bots) VALUES (?,?,?,?,?)',
      )
      .run(workerId, workerName.trim(), digest(token), entry.capabilities, entry.bots);
    ex.access.enrolled(entry.hash, workerId);
    ex.enrollments.enrolled(entry.hash, workerId);
    ex.db.exec('COMMIT');
  } catch (error) {
    ex.db.exec('ROLLBACK');
    throw error;
  }
  return { workerId, token };
}
export function enrollmentStep(ex: Execution, code: unknown, step: unknown) {
  required(code, 'Enrollment code', 200);
  return ex.enrollments.record(code as string, step, ex.now());
}
export async function checkBoundary(ex: Execution, workerId: string, waitMs = 15_000) {
  const requestedAt = ex.now();
  const read = () =>
    ex.workers().find((worker) => worker.id === workerId && !worker.revoked)?.inventory.boundary;
  if (!ex.send(workerId, { type: 'recheck_boundary' }))
    throw new Error('This computer is offline, so its boundary cannot be checked now.');
  const deadline = Date.now() + waitMs;
  for (;;) {
    const answer = read();
    if (answer && answer.checkedAt >= requestedAt) return answer;
    if (Date.now() >= deadline) throw new Error('The computer did not answer the check in time.');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
export function authenticate(ex: Execution, workerId: unknown, token: unknown) {
  if (typeof workerId !== 'string' || typeof token !== 'string') return false;
  const worker = ex.db
    .prepare('SELECT tokenHash,revoked FROM execution_workers WHERE id = ?')
    .get(workerId) as { tokenHash: string; revoked: number } | undefined;
  return (
    workerAdmits(worker) &&
    timingSafeEqual(Buffer.from(worker.tokenHash), Buffer.from(digest(token)))
  );
}
export function attach(ex: Execution, workerId: string, socket: WorkerSocket) {
  const prior = ex.connections.get(workerId);
  if (prior) prior.close(4001, 'New worker connection');
  ex.connections.set(workerId, socket);
  socket.on('message', (data) => {
    try {
      if (!connectionEvent(ex.connections.get(workerId), socket, 'message')) return;
      const worker = ex.db
        .prepare('SELECT revoked FROM execution_workers WHERE id=?')
        .get(workerId) as { revoked: number } | undefined;
      if (!workerAdmits(worker)) return socket.close(4003, 'Revoked');
      const message = JSON.parse(data.toString()) as WorkerMessage & { type?: unknown };
      if (message?.type === 'computer_result' || message?.type === 'computer_chunk') {
        ex.computerRpc?.reply(workerId, socket, message);
        return;
      }
      ex.receive(workerId, message);
    } catch {
      socket.close(4002, 'Invalid worker message');
    }
  });
  socket.on('close', () => {
    if (connectionEvent(ex.connections.get(workerId), socket, 'close'))
      ex.connections.delete(workerId);
    ex.computerRpc?.closed(workerId, socket);
  });
  socket.on('error', () => {});
}
export function workers(
  ex: Execution,
  { includeLocalSkills = false }: { includeLocalSkills?: boolean } = {},
): WorkerRecord[] {
  const settings = ex.access.settings(),
    active = new Map(
      (
        ex.db
          .prepare(
            "SELECT workerId,COUNT(*) AS n FROM execution_jobs WHERE workerId IS NOT NULL AND status IN ('running','waiting_approval','cancelling') GROUP BY workerId",
          )
          .all() as { workerId: string; n: number }[]
      ).map((row) => [row.workerId, row.n]),
    );
  const inventoryOf = (json: string): WorkerInventory => {
    const inventory: WorkerInventory = JSON.parse(json);
    if (!includeLocalSkills) delete inventory.localSkills;
    return inventory;
  };
  return (
    ex.db
      .prepare(
        'SELECT id,name,capabilities,bots,inventory,seen,revoked FROM execution_workers ORDER BY name,id',
      )
      .all() as WorkerRow[]
  ).map((w) => ({
    ...w,
    capabilities: JSON.parse(w.capabilities),
    botIds: JSON.parse(w.bots),
    bots: undefined,
    inventory: inventoryOf(w.inventory),
    access: w.revoked
      ? 'off'
      : (ACCESS_LEVELS as readonly unknown[]).includes(settings.get(w.id)?.access)
        ? settings.get(w.id)!.access
        : 'off',
    account: settings.get(w.id)?.account ?? WORKSPACE_OWNER,
    generalExecution: JSON.parse(w.inventory).capabilities?.includes(GENERAL_EXECUTION) === true,
    fileGrants: ex.db
      .prepare('SELECT botId,workspaceId,action FROM execution_file_grants WHERE workerId=?')
      .all(w.id) as FileGrant[],
    online:
      !w.revoked &&
      ex.connections.get(w.id)?.inventoryReady === true &&
      ex.now() - w.seen < ex.freshnessMs,
    activeJobs: active.get(w.id) ?? 0,
  }));
}
export function revoke(ex: Execution, workerId: string) {
  const jobs = ex.db
    .prepare(
      "SELECT id,generation FROM execution_jobs WHERE workerId=? AND status NOT IN ('completed','failed','cancelled','needs_review')",
    )
    .all(workerId) as Pick<JobRow, 'id' | 'generation'>[];
  for (const job of jobs)
    ex.send(workerId, { type: 'cancel', jobId: job.id, generation: job.generation });
  ex.db.exec('BEGIN IMMEDIATE');
  try {
    ex.db.prepare('UPDATE execution_workers SET revoked=1 WHERE id=?').run(workerId);
    ex.db
      .prepare(
        `UPDATE execution_jobs SET status='needs_review',reason='Worker revoked; inspect host processes and external effects before retrying.',reasonCode='worker_revoked',updated=? WHERE workerId=? AND status IN (${JOB_EDGES.revoke.from.map((state) => `'${state}'`).join(',')})`,
      )
      .run(ex.now(), workerId);
    for (const job of jobs) {
      ex.invalidateApprovals(job.id);
      ex.event(job.id, 'needs_review', { reason: 'worker_revoked_stop_unconfirmed' });
    }
    ex.db.exec('COMMIT');
  } catch (error) {
    ex.db.exec('ROLLBACK');
    throw error;
  }
  for (const job of ex
    .activeJobs()
    .filter((job) => !job.workerId && pinned(job.input) && job.input.workerId === workerId)) {
    ex.cancel(job.id);
    ex.access.recordOnce({
      event: 'decision',
      jobId: job.id,
      workerId,
      workerName: ex.access.name(workerId),
      botId: job.botId,
      chatId: job.chatId,
      command: pinnedText(job.input),
      decision: 'cancelled',
      reason: 'Computer revoked before the command started.',
    });
  }
  ex.connections.get(workerId)?.close(4003, 'Worker revoked');
  ex.tick();
  return { revoked: true };
}
export function setAccess(
  ex: Execution,
  workerId: string,
  level: string,
  account = WORKSPACE_OWNER,
) {
  const result = ex.access.set(workerId, level, account);
  if (result.changed && level === 'off') {
    ex.policy?.invalidateComputer(workerId);
    for (const job of ex
      .activeJobs()
      .filter(
        (job) =>
          pinned(job.input) && job.input.workerId === workerId && job.status !== 'cancelling',
      ))
      ex.cancel(job.id);
  }
  ex.tick();
  return { ...result, worker: ex.workers().find((w) => w.id === workerId) };
}
export function send(ex: Execution, workerId: string, message: CoordinatorMessage) {
  const socket = ex.connections.get(workerId);
  if (socket?.readyState === 1) {
    socket.send(JSON.stringify(message));
    return true;
  }
  return false;
}
