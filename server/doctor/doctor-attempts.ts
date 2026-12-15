import { classifyModelFailure, describeFailureKind } from '../models/index.ts';
import type { ChatRow, RunRow } from '../store/index.ts';
import { isLimit, MAX_ATTEMPTS, MIN, speedOf } from './doctor-ladder.ts';
import { caseTransitions, marks } from './doctor-cases.ts';
import type { CaseEnd, DoctorCaseRow } from './doctor-cases.ts';
import type { Doctor, RetryState } from './doctor.ts';

const ATTEMPT_GRACE_MS = 11 * MIN;
const BUSY_RETRY_MS = 30_000;
const BUSY = /still working|already working|already accepting/i;
type Thrown = { message?: unknown; handoffRefusal?: string } | null | undefined;

export async function tick(doctor: Doctor): Promise<void> {
  if (doctor.closed || doctor.ticking) return;
  doctor.ticking = true;
  doctor.lastCheckAt = doctor.now();
  try {
    for (const due of doctor.db
      .prepare(
        "SELECT id, status FROM doctor_cases WHERE status IN ('waiting','retrying') AND nextAt<=? ORDER BY nextAt LIMIT 20",
      )
      .all(doctor.now()) as Pick<DoctorCaseRow, 'id' | 'status'>[]) {
      if (doctor.closed) break;
      if (due.status === 'waiting') await doctor.attempt(due.id);
      else await doctor.settle(due.id);
    }
  } catch (error) {
    doctor.store.log(null, 'error', `Doctor: ${String((error as Error).message).slice(0, 300)}`);
  } finally {
    doctor.ticking = false;
  }
}

export function check(
  doctor: Doctor,
  row: DoctorCaseRow,
): { end: CaseEnd; state?: undefined } | { state: RetryState; end?: undefined } {
  let chat: ChatRow;
  try {
    chat = doctor.store.chat(row.chatId);
  } catch {
    return { end: ['superseded', 'gone'] };
  }
  const handoff = !!chat.parentId;
  const state = handoff ? doctor.handoffs?.state(chat) : doctor.retryState(chat);
  if (!state || state.run.id !== row.runId) return { end: ['superseded', 'newer'] };
  if (state.asker !== row.account) return { end: ['superseded', 'asker'] };
  if (!doctor.enabled()) return { end: ['off', null] };
  if (isLimit(row.kind))
    return {
      end: [
        'gave_up',
        'limit',
        { kind: row.kind, failure: describeFailureKind(row.kind, row.provider) },
      ],
    };
  if (handoff) {
    const failed = doctor.failedHandoff(row.chatId, state.run);
    const later = failed && doctor.laterHandoff(failed);
    if (later)
      return { end: ['superseded', 'later_handoff', { by: later.chatId, runId: later.runId }] };
    const blocked = doctor.handoffBlock(chat, row.account);
    if (blocked) return { end: blocked };
    return doctor.handoffs!.toolsRan(row.chatId, state.run)
      ? { end: ['not_retried', 'tools'] }
      : { state };
  }
  if (doctor.groups?.groupOfChat(row.chatId) || !doctor.privacy.canSendIn(row.account, row.chatId))
    return { end: ['superseded', 'cannot_send'] };
  if (doctor.resolved(row.chatId)) return { end: ['superseded', 'resolved'] };
  if (doctor.toolsRan(state.run)) return { end: ['not_retried', 'tools'] };
  return { state };
}

export async function attempt(doctor: Doctor, id: string): Promise<void> {
  let row = doctor.row(id);
  if (!row || row.status !== 'waiting' || doctor.attempting.has(id)) return;
  let checked = doctor.check(row);
  if (checked.end) {
    doctor.end(id, ...checked.end);
    return;
  }
  const parentId = (
    doctor.db.prepare('SELECT parentId FROM chats WHERE id=?').get(row.chatId) as
      | { parentId: string | null }
      | undefined
  )?.parentId;
  if ((await doctor.busy(row.chatId)) || (parentId && (await doctor.busy(parentId)))) {
    doctor.defer(id);
    return;
  }
  row = doctor.row(id);
  if (!row || row.status !== 'waiting') return;
  checked = doctor.check(row);
  if (checked.end) {
    doctor.end(id, ...checked.end);
    return;
  }
  const claimed = doctor.tx(() => {
    const { from, to } = caseTransitions.claim;
    const claim = doctor.db
      .prepare(
        `UPDATE doctor_cases SET status=?, attempts=attempts+1, nextAt=?, updated=? WHERE id=? AND status IN (${marks(from)}) RETURNING *`,
      )
      .get(to[0], doctor.now() + ATTEMPT_GRACE_MS, doctor.now(), id, ...from) as
      | DoctorCaseRow
      | undefined;
    if (claim)
      doctor.event(id, claim.account, 'attempt_started', {
        attempt: claim.attempts,
        actionId: `doctor-${id}-${claim.attempts}`,
      });
    return claim;
  });
  if (!claimed) return;
  doctor.attempting.add(id);
  try {
    const actionId = `doctor-${id}-${claimed.attempts}`;
    if (doctor.isHandoff(row.chatId))
      await doctor.handoffs!.resend(row.chatId, { account: row.account, actionId });
    else
      await doctor.retryTurn(row.chatId, {
        account: row.account,
        actionId,
        model: null,
        scope: 'once',
      });
  } catch (error) {
    await doctor.attemptThrew(claimed, error as Thrown);
    return;
  } finally {
    doctor.attempting.delete(id);
  }
  await doctor.settle(id);
}

export function defer(doctor: Doctor, id: string): void {
  const { from } = caseTransitions.defer;
  doctor.db
    .prepare(`UPDATE doctor_cases SET nextAt=? WHERE id=? AND status IN (${marks(from)})`)
    .run(doctor.now() + BUSY_RETRY_MS, id, ...from);
}

export async function attemptThrew(
  doctor: Doctor,
  row: DoctorCaseRow,
  error: Thrown,
): Promise<void> {
  const message = String(error?.message ?? error);
  const requestId = doctor.requestIdOf(row);
  if (
    doctor.db
      .prepare('SELECT 1 FROM runs WHERE chatId=? AND requestId=?')
      .get(row.chatId, requestId)
  )
    return doctor.settle(row.id);
  if (message === doctor.staleMessage) return void doctor.end(row.id, 'superseded', 'newer');
  if (error?.handoffRefusal)
    return void doctor.end(row.id, ...doctor.refusalEnd(error.handoffRefusal));
  if (/cancelled by Stop/i.test(message)) return void doctor.end(row.id, 'stopped');
  if (BUSY.test(message)) {
    doctor.change(
      row,
      'requeue',
      { status: 'waiting', attempts: row.attempts - 1, nextAt: doctor.now() + BUSY_RETRY_MS },
      'deferred',
      { attempt: row.attempts },
    );
    return;
  }
  const found = classifyModelFailure({ stopReason: 'error', errorMessage: message });
  const speed = speedOf(found.kind);
  const failed = {
    attempt: row.attempts,
    kind: found.kind,
    failure: describeFailureKind(found.kind, null),
    beforeRun: true,
  };
  if (isLimit(found.kind)) return void doctor.end(row.id, 'gave_up', 'limit', failed);
  if (speed && row.attempts < MAX_ATTEMPTS && doctor.enabled()) {
    if (
      doctor.schedule(
        row,
        'fail',
        { kind: found.kind },
        'attempt_failed',
        failed,
        doctor.now() + doctor.delay(speed, row.attempts),
        row.attempts + 1,
      )
    )
      return;
  }
  doctor.end(row.id, 'gave_up', speed ? 'exhausted' : 'error');
}

export async function settle(doctor: Doctor, id: string): Promise<void> {
  const row = doctor.row(id);
  if (!row || row.status !== 'retrying') return;
  const run = doctor.db
    .prepare('SELECT * FROM runs WHERE chatId=? AND requestId=?')
    .get(row.chatId, doctor.requestIdOf(row)) as RunRow | undefined;
  if (!run) {
    if (!doctor.attempting.has(id))
      doctor.change(
        row,
        'requeue',
        { status: 'waiting', attempts: row.attempts - 1, nextAt: doctor.now() },
        'restarted',
        { attempt: row.attempts },
      );
    return;
  }
  if (run.id !== row.runId)
    doctor.change(row, 'reattach', { runId: run.id }, 'run_started', {
      attempt: row.attempts,
      runId: run.id,
    });
  doctor.store.expireRuns();
  const status = (
    doctor.db.prepare('SELECT status FROM runs WHERE id=?').get(run.id) as Pick<RunRow, 'status'>
  ).status;
  if (status === 'running') {
    const { from } = caseTransitions.reattach;
    doctor.db
      .prepare(`UPDATE doctor_cases SET nextAt=? WHERE id=? AND status IN (${marks(from)})`)
      .run(doctor.now() + 60_000, id, ...from);
    return;
  }
  if (status === 'completed') return void doctor.end(id, 'healed');
  if (status === 'cancelled') return void doctor.end(id, 'stopped');
  if (status !== 'failed') return void doctor.end(id, 'gave_up', 'interrupted');
  if (doctor.store.latestRun(row.chatId)?.id !== run.id)
    return void doctor.end(id, 'superseded', 'newer');
  if (doctor.toolsRan(run)) return void doctor.end(id, 'gave_up', 'tools');
  const failure = await doctor.failureOf(row.chatId, run);
  if (doctor.row(id)?.status !== 'retrying') return;
  const failed = { attempt: row.attempts, kind: failure.kind, failure: failure.reason };
  if (isLimit(failure.kind)) return void doctor.end(id, 'gave_up', 'limit', failed);
  if (!failure.speed) return void doctor.end(id, 'gave_up', 'changed', failed);
  if (row.attempts >= MAX_ATTEMPTS) return void doctor.end(id, 'gave_up', 'exhausted', failed);
  if (!doctor.enabled()) return void doctor.end(id, 'off');
  doctor.schedule(
    row,
    'fail',
    { kind: failure.kind, provider: failure.provider, runId: run.id },
    'attempt_failed',
    failed,
    doctor.now() + doctor.delay(failure.speed, row.attempts),
    row.attempts + 1,
  );
}
