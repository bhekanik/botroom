import type { DatabaseSync } from 'node:sqlite';
import type { RunRow, Store } from '../store/index.ts';
import type { AttentionEvent } from './attention-model.ts';

const UNREAD_PER_CHAT = 50;
const RECEIVED_PER_CHAT = 150;

export type ChatAttentionSource = {
  db: DatabaseSync;
  store: Store;
  monitor: (chatId: string) => unknown;
  taskChats: () => ReadonlySet<string>;
  unread: (accountId: string) => AttentionEvent[];
  doctorSuperseded: (chatId: string, runId: string) => boolean;
  doctorJudged: (chatId: string, runId: string) => boolean;
};

export function requestCarriedOn(
  db: DatabaseSync,
  event: Pick<AttentionEvent, 'chatId' | 'timestamp'>,
): boolean {
  if (!Number.isFinite(event.timestamp)) return false;
  const last = db
    .prepare(
      `SELECT status FROM runs WHERE chatId=? AND status<>'unsent' AND rootRunId=(
        SELECT rootRunId FROM runs WHERE chatId=? AND status<>'unsent' AND created<=?
        ORDER BY created DESC, rowid DESC LIMIT 1
      ) ORDER BY created DESC, rowid DESC LIMIT 1`,
    )
    .get(event.chatId, event.chatId, event.timestamp) as Pick<RunRow, 'status'> | undefined;
  return last?.status === 'running' || last?.status === 'completed';
}

export function trimChatUnread(list: readonly AttentionEvent[]): AttentionEvent[] {
  const firstReply = list.find((event) => event.kind !== 'failure');
  const kept: AttentionEvent[] = [];
  for (const [index, event] of list.entries()) {
    if (
      index === 0 ||
      index >= list.length - UNREAD_PER_CHAT ||
      event.kind === 'failure' ||
      event === firstReply
    )
      kept.push(event);
  }
  return kept;
}

export function chatReceivedAndUnread(
  db: DatabaseSync,
  selected: string,
  allChatUnread: readonly AttentionEvent[],
  windowFirst: unknown,
): { received: AttentionEvent[]; unread: AttentionEvent[] } {
  let selectedUnread = trimChatUnread(allChatUnread).sort((a, b) => a.id - b.id);
  if (typeof windowFirst === 'string' || Number.isSafeInteger(windowFirst)) {
    const from = (
      db
        .prepare(
          "SELECT MIN(id) AS id FROM attention_events WHERE chatId=? AND CAST(json_extract(messageKey,'$[0]') AS TEXT)=?",
        )
        .get(selected, String(windowFirst)) as { id: number | null } | undefined
    )?.id;
    const first = from == null ? undefined : allChatUnread.find((event) => event.id >= from);
    if (first && !selectedUnread.includes(first))
      selectedUnread = [...selectedUnread, first].sort((a, b) => a.id - b.id);
  }
  const received = db
    .prepare(
      'SELECT * FROM (SELECT * FROM attention_events WHERE chatId=? ORDER BY id DESC LIMIT ?) ORDER BY id',
    )
    .all(selected, RECEIVED_PER_CHAT) as AttentionEvent[];
  const known = new Set(received.map((e) => e.id));
  for (const event of selectedUnread) if (!known.has(event.id)) received.push(event);
  received.sort((a, b) => a.id - b.id);
  return { received, unread: selectedUnread };
}

export async function chatAttentionSnapshot(
  source: ChatAttentionSource,
  accountId: string,
  selected: string,
  { windowFirst = null }: { windowFirst?: unknown } = {},
): Promise<{ received: AttentionEvent[]; unread: AttentionEvent[] }> {
  if (!source.taskChats().has(selected)) await source.monitor(selected);
  let delegated = false;
  try {
    delegated = !!source.store.chat(selected).parentId;
  } catch {}
  const run = source.store.latestRun(selected);
  const judged = run ? source.doctorJudged(selected, run.id) : false;
  const superseded = run && delegated ? source.doctorSuperseded(selected, run.id) : false;
  const chatUnread = source.unread(accountId).filter((event) => {
    if (event.chatId !== selected) return false;
    if (event.kind !== 'failure') return true;
    if (judged || requestCarriedOn(source.db, event)) return false;
    if (!delegated) return true;
    if (superseded) return false;
    return !(
      Number.isFinite(event.timestamp) &&
      run?.status === 'completed' &&
      run.created > event.timestamp!
    );
  });
  return chatReceivedAndUnread(source.db, selected, chatUnread, windowFirst);
}
