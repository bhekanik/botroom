import { describeFailureKind } from '../models/index.ts';
import type { ChatRow, RunRow } from '../store/index.ts';
import { LIVE_WINDOW_MS, MAX_ATTEMPTS } from './doctor-ladder.ts';
import type { CaseEnd, DoctorCaseRow } from './doctor-cases.ts';
import type { Doctor } from './doctor.ts';

const FAILED_HANDOFFS = `SELECT r.id AS runId, r.created, r.rowid AS position, d.id AS chatId, d.botId, p.botId AS senderId FROM runs r JOIN chats d ON d.id=r.chatId JOIN chats p ON p.id=d.parentId
  WHERE r.status='failed' AND r.created>=? AND (? IS NULL OR (d.botId=? AND p.botId=?))
  AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.chatId=r.chatId AND (n.created>r.created OR (n.created=r.created AND n.rowid>r.rowid)))
  AND NOT EXISTS (SELECT 1 FROM doctor_cases c WHERE c.runId=r.id)`;
const LATER_HANDOFFS = `SELECT r.id AS runId, d.id AS chatId FROM chats d JOIN chats p ON p.id=d.parentId JOIN runs r ON r.chatId=d.id
  WHERE d.id<>? AND d.botId=? AND p.botId=? AND r.status='completed' AND r.requestId NOT LIKE 'doctor-delegate-%'
  AND r.id=(SELECT l.id FROM runs l WHERE l.chatId=d.id ORDER BY l.created DESC, l.rowid DESC LIMIT 1)
  AND (r.created>? OR (r.created=? AND r.rowid>?)) ORDER BY r.created DESC, r.rowid DESC`;
const WAITING_HANDOFFS = `SELECT c.id AS caseId, r.id AS runId, r.created, r.rowid AS position, d.id AS chatId, d.botId, p.botId AS senderId FROM doctor_cases c
  JOIN runs r ON r.id=c.runId JOIN chats d ON d.id=c.chatId JOIN chats p ON p.id=d.parentId
  WHERE c.status='waiting' AND (? IS NULL OR (d.botId=? AND p.botId=?))`;
export type FailedHandoff = {
  chatId: string;
  botId: string;
  senderId: string;
  created: number;
  position: number;
  runId: string;
};
type LaterHandoff = { runId: string; chatId: string };

export function supersededHandoff(doctor: Doctor, chatId: string, runId: string): boolean {
  return !!doctor.db
    .prepare(
      "SELECT 1 FROM doctor_cases WHERE runId=? AND chatId=? AND status='superseded' AND reason='later_handoff'",
    )
    .get(runId, chatId);
}

export function supersedeHandoffs(doctor: Doctor, chatId: string | null = null): void {
  if (doctor.closed || !doctor.enabled()) return;
  let pair: [1 | null, string | null, string | null] = [null, null, null];
  if (chatId !== null) {
    const chat = doctor.db
      .prepare(
        'SELECT c.botId, p.botId AS senderId FROM chats c JOIN chats p ON p.id=c.parentId WHERE c.id=?',
      )
      .get(chatId) as { botId: string; senderId: string } | undefined;
    if (!chat) return;
    pair = [1, chat.botId, chat.senderId];
  }
  const since = chatId === null ? doctor.now() - LIVE_WINDOW_MS : 0;
  for (const failed of doctor.db.prepare(FAILED_HANDOFFS).all(since, ...pair) as FailedHandoff[]) {
    const account = doctor.privacy.chatOwner(failed.chatId);
    const later = doctor.laterHandoff(failed);
    if (!later) continue;
    const recorded = doctor.failures(failed.runId),
      at = doctor.now(),
      kind = recorded?.kind ?? 'unknown';
    doctor.tx(() => {
      if (
        !doctor.open(
          'openClosed',
          {
            id: failed.runId,
            chatId: failed.chatId,
            account,
            status: 'superseded',
            kind,
            runId: failed.runId,
            reason: 'later_handoff',
            provider: recorded?.provider ?? null,
          },
          at,
        )
      )
        return;
      doctor.event(failed.runId, account, 'found', {
        kind,
        failure: describeFailureKind(kind, recorded?.provider ?? null),
        runId: failed.runId,
      });
      doctor.event(failed.runId, account, 'superseded', {
        reason: 'later_handoff',
        by: later.chatId,
        runId: later.runId,
      });
    });
  }
  for (const waiting of doctor.db.prepare(WAITING_HANDOFFS).all(...pair) as (FailedHandoff & {
    caseId: string;
  })[]) {
    const later = doctor.laterHandoff(waiting);
    if (later)
      doctor.end(waiting.caseId, 'superseded', 'later_handoff', {
        by: later.chatId,
        runId: later.runId,
      });
  }
}

export function laterHandoff(
  doctor: Doctor,
  { chatId, botId, senderId, created, position }: Omit<FailedHandoff, 'runId'>,
): LaterHandoff | null {
  const account = doctor.privacy.chatOwner(chatId);
  return (
    (
      doctor.db
        .prepare(LATER_HANDOFFS)
        .all(chatId, botId, senderId, created, created, position) as LaterHandoff[]
    ).find((row) => doctor.privacy.chatOwner(row.chatId) === account) ?? null
  );
}

export function failedHandoff(
  doctor: Doctor,
  chatId: string,
  run: Pick<RunRow, 'id' | 'created'>,
): FailedHandoff | null {
  const chat = doctor.db
    .prepare(
      'SELECT c.botId, p.botId AS senderId FROM chats c JOIN chats p ON p.id=c.parentId WHERE c.id=?',
    )
    .get(chatId) as { botId: string; senderId: string } | undefined;
  const position = (
    doctor.db.prepare('SELECT rowid AS position FROM runs WHERE id=?').get(run.id) as
      | { position: number }
      | undefined
  )?.position;
  return chat && position !== undefined
    ? {
        chatId,
        botId: chat.botId,
        senderId: chat.senderId,
        created: run.created,
        position,
        runId: run.id,
      }
    : null;
}

export async function discoverHandoffsAround(doctor: Doctor, chatId: string): Promise<void> {
  if (!doctor.handoffs) return;
  let chat: ChatRow;
  try {
    chat = doctor.store.chat(chatId);
  } catch {
    return;
  }
  const ids =
    chat.parentId && doctor.store.thread(chatId)?.kind !== 'task'
      ? [chatId]
      : (
          doctor.db
            .prepare('SELECT id FROM chats WHERE rootId=? AND parentId IS NOT NULL')
            .all(chat.rootId) as { id: string }[]
        ).map((row) => row.id);
  for (const id of ids) await doctor.discoverHandoff(id);
}

export function handoffBlock(doctor: Doctor, chat: ChatRow, account: string): CaseEnd | null {
  if (doctor.resolved(chat.id) || doctor.resolved(chat.parentId) || doctor.resolved(chat.rootId))
    return ['superseded', 'resolved'];
  const refusal = doctor.handoffs!.refusal(chat, account);
  return refusal ? doctor.refusalEnd(refusal) : null;
}

export function refusalEnd(doctor: Doctor, reason: string): CaseEnd {
  if (reason === 'not_allowed') return ['not_retried', 'not_allowed'];
  if (reason === 'tools') return ['not_retried', 'tools'];
  if (reason === 'off') return ['off', null];
  return ['superseded', reason === 'gone' ? 'gone' : 'cannot_send'];
}

export async function discoverHandoff(doctor: Doctor, chatId: string): Promise<void> {
  if (doctor.closed || !doctor.handoffs) return;
  let chat: ChatRow;
  try {
    chat = doctor.store.chat(chatId);
  } catch {
    return;
  }
  if (
    !chat.parentId ||
    doctor.db.prepare("SELECT 1 FROM doctor_cases WHERE chatId=? AND status='retrying'").get(chatId)
  )
    return;
  const state = doctor.handoffs.state(chat);
  if (!state) return;
  const { run, asker } = state;
  const existing = doctor.db
    .prepare('SELECT * FROM doctor_cases WHERE runId=? ORDER BY updated DESC, rowid DESC LIMIT 1')
    .get(run.id) as DoctorCaseRow | undefined;
  if (existing && existing.status !== 'off') return;
  if (!doctor.enabled() || run.created < doctor.now() - LIVE_WINDOW_MS) return;
  const failed = doctor.failedHandoff(chatId, run);
  if (!failed || doctor.laterHandoff(failed) || doctor.handoffBlock(chat, asker)) return;
  const failure = await doctor.failureOf(chatId, run);
  if (!failure.speed || doctor.closed) return;
  if (doctor.store.latestRun(chatId)?.id !== run.id || !doctor.enabled()) return;
  const at = doctor.now();
  const found = { kind: failure.kind, failure: failure.reason, runId: run.id };
  if (doctor.handoffs.toolsRan(chatId, run)) {
    doctor.tx(() => {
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
        return;
      doctor.event(run.id, asker, 'found', found);
      doctor.event(run.id, asker, 'not_eligible', { rule: 'tools', kind: failure.kind });
    });
    return;
  }
  const attempts = existing?.attempts ?? 0;
  if (attempts >= MAX_ATTEMPTS) return;
  const nextAt = at + doctor.delay(failure.speed, attempts);
  doctor.tx(() => {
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
}
