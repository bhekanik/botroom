import type { DatabaseSync } from 'node:sqlite';
import type { Attention } from './attention.ts';
import type { FailureSeenInput } from './attention-model.ts';

export type Reader = { account: string; accountId: string };
const FAILED = ['failed', 'interrupted', 'expired'];

export function failureSeen(db: DatabaseSync, account: string, runId: string): boolean {
  return !!db
    .prepare('SELECT 1 FROM failure_seen WHERE accountId=? AND runId=?')
    .get(account, runId);
}

const markFailure = (db: DatabaseSync, account: string, runId: string) =>
  db
    .prepare('INSERT OR IGNORE INTO failure_seen(accountId,runId) VALUES (?,?)')
    .run(account, runId);

function readEvents(
  { db, unreadCache }: Attention,
  accountId: string,
  chatId: string,
  kind: 'failure' | null,
) {
  const rows = db
    .prepare(
      'INSERT OR IGNORE INTO attention_reads(accountId,eventId) SELECT ?, id FROM attention_events WHERE chatId=? AND (? IS NULL OR kind=?) RETURNING eventId',
    )
    .all(accountId, chatId, kind, kind) as { eventId: number }[];
  for (const { eventId } of rows) unreadCache.get(accountId)?.rows.delete(eventId);
}

export function seeFailure(
  attention: Attention,
  { account, accountId }: Reader,
  { chatId, runId }: FailureSeenInput,
) {
  const { db } = attention;
  if (
    typeof account !== 'string' ||
    !account ||
    typeof chatId !== 'string' ||
    typeof runId !== 'string'
  )
    throw new Error('Name the chat and the run that failed.');
  if (runId.startsWith('escalation-') || runId.startsWith('reconnect-')) {
    const owned = runId.startsWith('escalation-')
      ? db
          .prepare("SELECT 1 FROM group_escalations WHERE id=? AND account=? AND status='open'")
          .get(runId.slice('escalation-'.length), account)
      : db
          .prepare(
            "SELECT 1 FROM app_reconnect_requests WHERE id=? AND account=? AND status='pending'",
          )
          .get(runId.slice('reconnect-'.length), account);
    if (
      !owned ||
      !attention.pending().some((item) => item.chatId === chatId && item.target === runId)
    )
      return { saved: false };
    markFailure(db, account, runId);
    return { saved: true };
  }
  if (runId.startsWith('job-')) {
    const job = db
      .prepare('SELECT status FROM execution_jobs WHERE id=? AND chatId=?')
      .get(runId.slice(4), chatId);
    if (
      !job &&
      !attention.pending().some((item) => item.chatId === chatId && item.target === runId)
    )
      throw new Error('That job does not belong to this chat.');
    markFailure(db, account, runId);
    return { saved: true };
  }
  const run = attention.store.runById(runId);
  if (!run || run.chatId !== chatId) throw new Error('That run does not belong to this chat.');
  if (!FAILED.includes(run.status)) return { saved: false };
  markFailure(db, account, runId);
  readEvents(attention, accountId, chatId, 'failure');
  return { saved: true };
}

export function seeThreads(
  attention: Attention,
  { account, accountId }: Reader,
  chatIds: readonly string[],
) {
  const { db, store } = attention;
  const chats = new Set(chatIds);
  for (const chatId of chats) {
    readEvents(attention, accountId, chatId, null);
    const run = store.latestRun(chatId);
    if (run && FAILED.includes(run.status)) markFailure(db, account, run.id);
  }
  for (const item of attention.pending())
    if (item.kind === 'failure' && chats.has(item.chatId) && item.target.startsWith('job-'))
      markFailure(db, account, item.target);
}
