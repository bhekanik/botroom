import { randomUUID } from 'node:crypto';
import { notifyAdmission } from '../conversation/index.ts';
import type { AdmissionNotification } from '../conversation/index.ts';
import { parse } from './dream-encoding.ts';
import type {
  DreamAuthority,
  DreamJob,
  DreamReport,
  RollbackRow,
  StoredDreamJob,
} from './dream-records.ts';
import { decideDreamJob } from './dream.machine.ts';
import type { DreamJobDecision, DreamJobEvent, dreamJobStatuses } from './dream.machine.ts';
import type { Dream } from './dream.ts';

export type DreamJobStatus = (typeof dreamJobStatuses)[number];

export function moveJob(
  dream: Dream,
  id: string,
  event: DreamJobEvent,
  report: DreamReport | null = null,
): DreamJobDecision {
  const stored =
    (
      dream.db.prepare('SELECT status FROM dream_jobs WHERE id=?').get(id) as
        | { status: string }
        | undefined
    )?.status ?? null;
  const decision = decideDreamJob(stored, event);
  if (decision.disposition === 'applied')
    dream.db
      .prepare('UPDATE dream_jobs SET status=?,report=COALESCE(?,report) WHERE id=? AND status=?')
      .run(decision.status, report && JSON.stringify(report), id, stored);
  else if (report)
    dream.db.prepare('UPDATE dream_jobs SET report=? WHERE id=?').run(JSON.stringify(report), id);
  return decision;
}
export function job(dream: Dream, id: string): DreamJob | undefined {
  const r = dream.db
    .prepare(
      'SELECT j.*,s.generation,s.verifier FROM dream_jobs j LEFT JOIN dream_staging s ON s.jobId=j.id WHERE j.id=?',
    )
    .get(id) as StoredDreamJob | undefined;
  return (
    r &&
    ({
      ...r,
      authority: parse(r.authority),
      window: parse(r.window),
      proposal: parse(r.proposal),
      report: parse(r.report),
      verifier: parse(r.verifier ?? null),
    } as DreamJob)
  );
}
export function reconcile(dream: Dream, botId?: string): void {
  const bots = new Set<string>();
  for (const row of dream.db
    .prepare(
      `SELECT id,botId,deadline,proposal IS NOT NULL AND window IS NOT NULL AS planSaved FROM dream_jobs WHERE status IN ('interrupted','partial','recovery_waiting') ${botId ? 'AND botId=?' : ''} ORDER BY created,rowid`,
    )
    .all(...(botId ? [botId] : [])) as {
    id: string;
    botId: string;
    deadline: number;
    planSaved: number;
  }[]) {
    if (
      dream.moveJob(row.id, {
        type: 'reconcile',
        planSaved: row.planSaved === 1,
        pastDeadline: row.deadline <= dream.now(),
      }).disposition === 'applied'
    )
      bots.add(row.botId);
  }
  for (const botId of bots) dream.resumeNext(botId);
}
export function resumeNext(dream: Dream, botId: string): void {
  if (
    dream.closed ||
    dream.db.prepare("SELECT 1 FROM dream_jobs WHERE botId=? AND status='running'").get(botId)
  )
    return;
  const next = dream.db
    .prepare(
      "SELECT id FROM dream_jobs WHERE botId=? AND status='recovery_waiting' ORDER BY created,rowid LIMIT 1",
    )
    .get(botId) as { id: string } | undefined;
  if (next && dream.moveJob(next.id, { type: 'resume' }).disposition === 'applied')
    dream.launch(next.id, true);
}
export function launch(dream: Dream, id: string, recover = false): void {
  const controller = new AbortController(),
    botId = (dream.job(id) as DreamJob).botId;
  const promise = Promise.resolve()
    .then(() => dream.run(id, controller, recover))
    .finally(() => {
      dream.active.delete(id);
      dream.resumeNext(botId);
    });
  dream.active.set(id, { controller, promise });
}
export async function bounded<Result>(
  dream: Dream,
  job: DreamJob,
  controller: AbortController,
  operation: () => Result | Promise<Result>,
): Promise<Result> {
  dream.check(job);
  const signal = controller.signal;
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('Dream stopped.'));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    const result = await Promise.race([Promise.resolve().then(operation), cancelled]);
    dream.check(job);
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
export function list(dream: Dream, botId: string) {
  const latest = dream.latestRollback(botId)?.jobId;
  return (
    dream.db
      .prepare('SELECT id FROM dream_jobs WHERE botId=? ORDER BY created DESC,rowid DESC LIMIT 10')
      .all(botId) as { id: string }[]
  ).map((r) => {
    const j = dream.job(r.id) as DreamJob,
      rollback = dream.db.prepare('SELECT * FROM dream_rollbacks WHERE jobId=?').get(j.id) as
        | RollbackRow
        | undefined;
    return {
      id: j.id,
      chatId: j.chatId,
      status: j.status,
      created: j.created,
      deadline: j.deadline,
      report: j.report,
      rollback: rollback
        ? {
            available:
              rollback.undoneAt === null &&
              j.status === 'completed' &&
              latest === j.id &&
              rollback.expiresAt > dream.now(),
            noteCount: rollback.noteCount,
            undoneAt: rollback.undoneAt,
          }
        : null,
    };
  });
}
export function runningFor(dream: Dream, botId: string): boolean {
  return Boolean(
    dream.db
      .prepare(
        "SELECT 1 FROM dream_jobs WHERE botId=? AND status IN ('running','recovery_waiting')",
      )
      .get(botId),
  );
}
export function requested(dream: Dream, botId: string, requestId: string): boolean {
  return Boolean(
    dream.db
      .prepare('SELECT 1 FROM dream_requests WHERE botId=? AND requestId=?')
      .get(botId, requestId),
  );
}
export function check(dream: Dream, job: Pick<DreamJob, 'id'>): DreamJob {
  const current = dream.job(job.id);
  if (dream.closed || current?.status !== 'running' || current.deadline <= dream.now())
    throw new Error('Dream stopped or expired.');
  dream.authorize(current);
  return current;
}
export function start(
  dream: Dream,
  { chatId, requestId }: { chatId: string; requestId: unknown },
  authority: DreamAuthority = { kind: 'owner' },
  { onAdmitted = null }: { onAdmitted?: AdmissionNotification | null } = {},
): DreamJob {
  if (dream.closed) throw new Error('Dream service closed.');
  if (typeof requestId !== 'string' || !requestId || requestId.length > 160)
    throw new Error('A bounded dream request ID is required.');
  const chat = dream.store.chat(chatId);
  dream.authorize({ botId: chat.botId, chatId, authority });
  dream.reconcile(chat.botId);
  let job,
    createdNew = false;
  dream.db.exec('BEGIN IMMEDIATE');
  try {
    const prior = dream.db
      .prepare('SELECT jobId AS id,chatId FROM dream_requests WHERE botId=? AND requestId=?')
      .get(chat.botId, requestId) as { id: string; chatId: string } | undefined;
    if (prior && prior.chatId !== chatId) throw new Error('Dream request identity changed.');
    const joined =
      prior ||
      (dream.db
        .prepare("SELECT id FROM dream_jobs WHERE botId=? AND status='running'")
        .get(chat.botId) as { id: string } | undefined);
    if (joined) job = dream.job(joined.id) as DreamJob;
    else {
      if (dream.inflight >= 2)
        throw new Error('Dream inference is still cancelling; wait before starting another pass.');
      const id = randomUUID(),
        created = dream.now(),
        deadline = Math.min(created + dream.timeoutMs, authority.deadline ?? Infinity);
      dream.db.prepare('INSERT INTO dream_jobs VALUES (?,?,?,?,?,?,?,?,NULL,NULL,?)').run(
        id,
        chat.botId,
        chatId,
        requestId,
        (decideDreamJob(null, { type: 'start' }) as { status: DreamJobStatus }).status,
        created,
        deadline,
        JSON.stringify(authority),
        JSON.stringify({
          covered: [],
          skipped: [],
          notes: [],
          resolved: [],
          limits: { chats: 20, entries: 128, inputCharacters: 24000, calls: 1, effects: 4 },
          shared: 'not processed',
        }),
      );
      job = dream.job(id) as DreamJob;
      createdNew = true;
    }
    if (!prior)
      dream.db
        .prepare('INSERT INTO dream_requests VALUES (?,?,?,?)')
        .run(chat.botId, requestId, chatId, job.id);
    notifyAdmission(onAdmitted, {
      kind: 'dream',
      chatId,
      requestId,
      jobId: job.id,
      botId: job.botId,
    });
    dream.db.exec('COMMIT');
  } catch (error) {
    dream.db.exec('ROLLBACK');
    throw error;
  }
  if (createdNew) dream.launch(job.id);
  return job;
}
export async function wait(dream: Dream, id: string): Promise<DreamJob | undefined> {
  while (dream.job(id)?.status === 'recovery_waiting') {
    const running = [...dream.active.values()].map((a) => a.promise);
    if (!running.length) break;
    await Promise.race(running);
  }
  await dream.active.get(id)?.promise;
  return dream.job(id);
}
export function stop(dream: Dream, id: string): DreamJob | undefined {
  const job = dream.job(id);
  if (!job) throw new Error('Dream not found.');
  dream.moveJob(id, { type: 'stop' });
  dream.active.get(id)?.controller.abort();
  return dream.job(id);
}
export function stopChat(dream: Dream, chatId: string): void {
  for (const r of dream.db
    .prepare(
      "SELECT DISTINCT j.id FROM dream_jobs j JOIN dream_requests r ON r.jobId=j.id WHERE r.chatId=? AND j.status IN ('running','recovery_waiting','partial','interrupted')",
    )
    .all(chatId) as { id: string }[])
    dream.stop(r.id);
}
export function excludeSource(dream: Dream, chatId: string): void {
  const { botId } = dream.store.chat(chatId);
  for (const { id } of dream.db
    .prepare(
      "SELECT id FROM dream_jobs WHERE botId=? AND status IN ('running','recovery_waiting','partial','interrupted')",
    )
    .all(botId) as { id: string }[]) {
    const job = dream.job(id) as DreamJob;
    const couldReadSource =
      !job.authority.only &&
      dream.sameAudience(job.chatId, chatId) &&
      (!job.window || job.window.some((source) => source.chatId === chatId));
    if (job.chatId === chatId || couldReadSource) dream.stop(id);
  }
}
