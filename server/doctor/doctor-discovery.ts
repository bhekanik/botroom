import { WORKSPACE_OWNER } from '../access/index.ts';
import type { ChatRow } from '../store/index.ts';
import { LIVE_WINDOW_MS, MAX_ATTEMPTS } from './doctor-ladder.ts';
import type { DoctorCaseRow, EventDetail } from './doctor-cases.ts';
import type { Doctor } from './doctor.ts';

const CANDIDATES = `SELECT r.chatId FROM runs r WHERE r.status='failed' AND r.created>=?
  AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.chatId=r.chatId AND (n.created>r.created OR (n.created=r.created AND n.rowid>r.rowid)))
  AND NOT EXISTS (SELECT 1 FROM doctor_cases c WHERE c.runId=r.id AND c.status<>'off')`;

const HANDOFF_CANDIDATES = `SELECT r.chatId FROM runs r JOIN chats d ON d.id=r.chatId WHERE r.status='failed' AND d.parentId IS NOT NULL AND r.created>=?
  AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.chatId=r.chatId AND (n.created>r.created OR (n.created=r.created AND n.rowid>r.rowid)))
  AND NOT EXISTS (SELECT 1 FROM doctor_cases c WHERE c.runId=r.id AND c.status<>'off')`;

export function cutAudited(
  doctor: Doctor,
  { chatId, compactionId, quality }: { chatId: string; compactionId: string; quality: unknown },
): boolean {
  if (doctor.closed || !doctor.enabled()) return false;
  let chat: ChatRow;
  try {
    chat = doctor.store.chat(chatId);
  } catch {
    return false;
  }
  const account = doctor.privacy.chatOwner(chat.id) ?? WORKSPACE_OWNER,
    at = doctor.now();
  return doctor.tx(() => {
    if (quality === 'ok') {
      let closed = false;
      for (const row of doctor.db
        .prepare(
          "SELECT * FROM doctor_cases WHERE chatId=? AND kind='compaction_degraded' AND status='not_retried'",
        )
        .all(chatId) as DoctorCaseRow[]) {
        closed =
          doctor.change(
            row,
            'supersedeCut',
            { status: 'superseded', reason: 'later_cut' },
            'superseded',
            { reason: 'later_cut', compactionId },
          ) || closed;
      }
      return closed;
    }
    if (quality !== 'degraded') return false;
    const id = `cut-${compactionId}`;
    if (
      !doctor.open(
        'discover',
        {
          id,
          chatId,
          account,
          status: 'not_retried',
          kind: 'compaction_degraded',
          runId: compactionId,
          reason: 'summary',
        },
        at,
      )
    )
      return false;
    doctor.event(id, account, 'found', { kind: 'compaction_degraded', compactionId });
    return true;
  });
}

export async function discover(
  doctor: Doctor,
  chatId: string,
  { window = LIVE_WINDOW_MS, by = null }: { window?: number; by?: string | null } = {},
): Promise<'waiting' | 'not_retried' | 'resumed' | null> {
  if (doctor.closed) return null;
  let chat: ChatRow;
  try {
    chat = doctor.store.chat(chatId);
  } catch {
    return null;
  }
  if (
    doctor.db.prepare("SELECT 1 FROM doctor_cases WHERE chatId=? AND status='retrying'").get(chatId)
  )
    return null;
  const state = doctor.retryState(chat);
  if (!state) return null;
  const { run, asker } = state;
  const existing = doctor.db
    .prepare('SELECT * FROM doctor_cases WHERE runId=? ORDER BY updated DESC, rowid DESC LIMIT 1')
    .get(run.id) as DoctorCaseRow | undefined;
  if (existing && existing.status !== 'off') return null;
  if (!doctor.enabled() || run.created < doctor.now() - window) return null;
  if (
    doctor.groups?.groupOfChat(chatId) ||
    !doctor.privacy.canSendIn(asker, chatId) ||
    doctor.resolved(chatId)
  )
    return null;
  const failure = await doctor.failureOf(chatId, run);
  if (!failure.speed || doctor.closed) return null;
  if (doctor.store.latestRun(chatId)?.id !== run.id || !doctor.enabled()) return null;
  const at = doctor.now();
  const found: EventDetail = { kind: failure.kind, failure: failure.reason, runId: run.id };
  if (by) found.by = by;
  if (doctor.toolsRan(run)) {
    const made = doctor.tx(() => {
      if (
        !doctor.open(
          'discover',
          {
            id: run.id,
            chatId,
            account: asker,
            status: 'not_retried',
            kind: failure.kind,
            runId: run.id,
            reason: 'tools',
            provider: failure.provider,
          },
          at,
        )
      )
        return false;
      doctor.event(run.id, asker, 'found', found);
      doctor.event(run.id, asker, 'not_eligible', { rule: 'tools', kind: failure.kind });
      return true;
    });
    return made ? 'not_retried' : null;
  }
  const attempts = existing?.attempts ?? 0;
  if (attempts >= MAX_ATTEMPTS) return null;
  const nextAt = at + doctor.delay(failure.speed, attempts);
  const changed = doctor.tx(() => {
    if (existing)
      return doctor.schedule(
        existing,
        'resume',
        { kind: failure.kind, provider: failure.provider, reason: null },
        'resumed',
        { kind: failure.kind },
        nextAt,
        attempts + 1,
      );
    if (
      !doctor.open(
        'discover',
        {
          id: run.id,
          chatId,
          account: asker,
          status: 'waiting',
          kind: failure.kind,
          nextAt,
          runId: run.id,
          provider: failure.provider,
        },
        at,
      )
    )
      return false;
    doctor.event(run.id, asker, 'found', found);
    doctor.event(run.id, asker, 'scheduled', { due: nextAt, attempt: 1 });
    return true;
  });
  return changed ? (existing ? 'resumed' : 'waiting') : null;
}

export async function scan(
  doctor: Doctor,
  { window = LIVE_WINDOW_MS, by = null }: { window?: number; by?: string | null } = {},
): Promise<{ checked: number; found: number; retried: number }> {
  const done = { checked: 0, found: 0, retried: 0 };
  if (doctor.closed) return done;
  for (const { chatId } of doctor.db.prepare(CANDIDATES).all(doctor.now() - window) as {
    chatId: string;
  }[]) {
    const outcome = await doctor.discover(chatId, { window, by });
    done.checked++;
    if (outcome === 'waiting' || outcome === 'not_retried') done.found++;
    if (outcome === 'waiting' || outcome === 'resumed') done.retried++;
  }
  if (by === null) {
    doctor.supersedeHandoffs();
    for (const { chatId } of doctor.handoffs
      ? (doctor.db.prepare(HANDOFF_CANDIDATES).all(doctor.now() - LIVE_WINDOW_MS) as {
          chatId: string;
        }[])
      : [])
      await doctor.discoverHandoff(chatId);
  }
  return done;
}

export async function runEnded(doctor: Doctor, chatId: string): Promise<void> {
  if (doctor.closed) return;
  try {
    for (const { id } of doctor.db
      .prepare("SELECT id FROM doctor_cases WHERE chatId=? AND status='retrying'")
      .all(chatId) as { id: string }[])
      await doctor.settle(id);
    await doctor.discover(chatId);
    doctor.supersedeHandoffs(chatId);
    await doctor.discoverHandoffsAround(chatId);
  } catch {}
}

export async function recover(doctor: Doctor): Promise<void> {
  for (const { id } of doctor.db
    .prepare("SELECT id FROM doctor_cases WHERE status='retrying'")
    .all() as { id: string }[])
    await doctor.settle(id);
  await doctor.scan();
}
