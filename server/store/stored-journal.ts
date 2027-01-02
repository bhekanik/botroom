import { createHash, randomUUID } from 'node:crypto';

import { JOURNAL_PAYLOAD_LIMIT, journalText } from './journal-text.ts';

import { required } from '../access/index.ts';

import type {
  EpisodeRow,
  JournalAnchorRow,
  JournalEntryRow,
  JournalMeta,
  JournalPayload,
  StoredJournalEntryRow,
} from './rows.ts';

import type { Store } from './store.ts';

export function storeJournalAppend(
  store: Pick<Store, 'tx' | 'journalEntry' | 'db'>,
  chatId: string,
  kind: string,
  payload: JournalPayload | null = {},
  meta: JournalMeta = {},
): JournalEntryRow {
  required(chatId, 'Chat', 200);
  required(kind, 'Journal kind', 80);
  return store.tx(() => {
    if (meta.id !== undefined) {
      const existing = store.journalEntry(meta.id);
      if (existing) return existing;
    }
    const body = JSON.stringify(payload ?? {});
    if (body.length > JOURNAL_PAYLOAD_LIMIT)
      throw new Error(`A journal payload is at most ${JOURNAL_PAYLOAD_LIMIT} characters.`);
    const seq =
      ((
        store.db
          .prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM journal_entries WHERE chatId=?')
          .get(chatId) as { seq: number }
      ).seq || 0) + 1;
    const id = meta.id ?? randomUUID();
    const hash = createHash('sha256').update(body).digest('hex');
    store.db
      .prepare(`INSERT INTO journal_entries
        (id,chatId,episodeId,seq,kind,authorKind,authorId,audience,runId,helperRunId,workItemId,artifactId,piEntryId,payloadJson,hash,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        id,
        chatId,
        meta.episodeId ?? null,
        seq,
        kind,
        meta.authorKind ?? 'system',
        meta.authorId ?? null,
        meta.audience ?? null,
        meta.runId ?? null,
        meta.helperRunId ?? null,
        meta.workItemId ?? null,
        meta.artifactId ?? null,
        meta.piEntryId ?? null,
        body,
        hash,
        Date.now(),
      );
    const text = journalText(kind, payload);
    if (text)
      store.db
        .prepare('INSERT INTO journal_fts(entry_id,chat_id,kind,text) VALUES (?,?,?,?)')
        .run(id, chatId, kind, text);
    return store.journalEntry(id)!;
  });
}

export function storeJournalAnchors(
  store: Pick<Store, 'db'>,
  chatId: string,
  { runIds = [], piEntryIds = [] }: { runIds?: string[]; piEntryIds?: string[] } = {},
): JournalAnchorRow[] {
  const clauses: string[] = [],
    args = [chatId];
  if (runIds.length) {
    clauses.push(`(piEntryId IS NULL AND runId IN (${runIds.map(() => '?').join(',')}))`);
    args.push(...runIds);
  }
  if (piEntryIds.length) {
    clauses.push(`piEntryId IN (${piEntryIds.map(() => '?').join(',')})`);
    args.push(...piEntryIds);
  }
  if (!clauses.length) return [];
  return store.db
    .prepare(
      `SELECT id, runId, piEntryId, authorKind FROM journal_entries WHERE chatId=? AND kind IN ('message','outcome') AND (${clauses.join(' OR ')}) ORDER BY seq`,
    )
    .all(...args) as JournalAnchorRow[];
}

export function storeJournalReindex(store: Pick<Store, 'tx' | 'db' | 'journalIndexRows'>): {
  indexed: number;
} {
  return store.tx(() => {
    store.db.exec('DELETE FROM journal_fts');
    const insert = store.db.prepare(
      'INSERT INTO journal_fts(entry_id,chat_id,kind,text) VALUES (?,?,?,?)',
    );
    let indexed = 0;
    for (const row of store.journalIndexRows()) {
      insert.run(...row);
      indexed += 1;
    }
    return { indexed };
  });
}

export function storeJournalEntry(store: Pick<Store, 'db'>, id: string): JournalEntryRow | null {
  const row = store.db.prepare('SELECT * FROM journal_entries WHERE id=?').get(id) as
    | StoredJournalEntryRow
    | undefined;
  return row ? { ...row, payload: JSON.parse(row.payloadJson) } : null;
}

export function storeLastMessageLines(
  store: Pick<Store, 'db'>,
  chatIds: string[],
  max = 120,
): Map<string, string | null> {
  if (!chatIds.length) return new Map();
  const rows = store.db
    .prepare(
      "SELECT c.value AS chatId, (SELECT payloadJson FROM journal_entries WHERE chatId=c.value AND kind='message' AND authorKind IN ('person','bot') AND helperRunId IS NULL ORDER BY seq DESC LIMIT 1) AS payloadJson FROM json_each(?) c",
    )
    .all(JSON.stringify(chatIds)) as { chatId: string; payloadJson: string | null }[];
  return new Map(rows.map((row) => [row.chatId, messageLine(row.payloadJson, max)]));
}

function messageLine(payloadJson: string | null, max: number): string | null {
  if (payloadJson === null) return null;
  let text: unknown;
  try {
    text = JSON.parse(payloadJson).text;
  } catch {
    return null;
  }
  const line =
    typeof text === 'string'
      ? text
          .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/g, '$1')
          .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
          .replace(/(^|[^\w])([*_])([^\s*_](?:[^*_]*?[^\s*_])?)\2(?=[^\w]|$)/g, '$1$3')
          .replace(/\s+/g, ' ')
          .trim()
      : '';
  return line ? (line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`) : null;
}

export function storeJournalList(
  store: Pick<Store, 'db'>,
  chatId: string,
  { after = 0, limit = 100 }: { after?: number; limit?: number } = {},
): JournalEntryRow[] {
  const n = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 500) : 100;
  return (
    store.db
      .prepare('SELECT * FROM journal_entries WHERE chatId=? AND seq>? ORDER BY seq ASC LIMIT ?')
      .all(chatId, Number.isSafeInteger(after) ? after : 0, n) as StoredJournalEntryRow[]
  ).map((row) => ({ ...row, payload: JSON.parse(row.payloadJson) }));
}

export function storeEpisodeCurrent(store: Pick<Store, 'db'>, chatId: string): EpisodeRow | null {
  return (
    (store.db
      .prepare("SELECT * FROM episodes WHERE chatId=? AND status='open' ORDER BY seq DESC LIMIT 1")
      .get(chatId) as EpisodeRow | undefined) ?? null
  );
}

export function storeEpisode(
  store: Pick<Store, 'db'>,
  chatId: string,
  id: string,
): EpisodeRow | null {
  return (
    (store.db.prepare('SELECT * FROM episodes WHERE chatId=? AND id=?').get(chatId, id) as
      | EpisodeRow
      | undefined) ?? null
  );
}

export function storeEpisodeList(
  store: Pick<Store, 'db'>,
  chatId: string,
  limit = 20,
): EpisodeRow[] {
  const n = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 20;
  return store.db
    .prepare('SELECT * FROM episodes WHERE chatId=? ORDER BY seq DESC LIMIT ?')
    .all(chatId, n) as EpisodeRow[];
}

export function storeEpisodeOpen(
  store: Pick<Store, 'episodeCurrent' | 'tx' | 'db' | 'journalAppend'>,
  chatId: string,
  title = 'New chapter',
): EpisodeRow {
  const open = store.episodeCurrent(chatId);
  if (open) return open;
  required(chatId, 'Chat', 200);
  required(title, 'Chapter title', 120);
  return store.tx(() => {
    const seq =
      ((
        store.db
          .prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM episodes WHERE chatId=?')
          .get(chatId) as { seq: number }
      ).seq || 0) + 1;
    const id = randomUUID();
    const marker = store.journalAppend(
      chatId,
      'chapter_opened',
      { episodeId: id, title },
      { episodeId: id },
    );
    store.db
      .prepare(
        'INSERT INTO episodes(id,chatId,seq,title,status,pinned,startEntryId,openedAt,revision) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(id, chatId, seq, title, 'open', 0, marker.id, Date.now(), 1);
    return store.episodeCurrent(chatId)!;
  });
}

export function storeEpisodeRename(
  store: Pick<Store, 'episode' | 'db' | 'journalAppend'>,
  chatId: string,
  id: string,
  title: string,
  expectedRevision: number,
): EpisodeRow {
  required(title, 'Chapter title', 120);
  const row = store.episode(chatId, id);
  if (!row) throw new Error('Chapter not found.');
  if (row.revision !== expectedRevision) throw new Error('Chapter changed. Refresh and try again.');
  const changed = store.db
    .prepare('UPDATE episodes SET title=?, revision=revision+1 WHERE id=? AND revision=?')
    .run(title, id, expectedRevision);
  if (!changed.changes) throw new Error('Chapter changed. Refresh and try again.');
  store.journalAppend(chatId, 'chapter_renamed', { episodeId: id, title }, { episodeId: id });
  return store.episode(chatId, id)!;
}

export function storeEpisodeClose(
  store: Pick<Store, 'episode' | 'tx' | 'db' | 'journalAppend'>,
  chatId: string,
  id: string,
  expectedRevision: number,
  reason = 'closed',
): EpisodeRow {
  const row = store.episode(chatId, id);
  if (!row) throw new Error('Chapter not found.');
  if (row.status !== 'open') return row;
  if (row.revision !== expectedRevision) throw new Error('Chapter changed. Refresh and try again.');
  return store.tx(() => {
    const messages = store.db
      .prepare(
        "SELECT payloadJson FROM journal_entries WHERE episodeId=? AND kind='message' ORDER BY seq",
      )
      .all(id) as { payloadJson: string }[];
    const last: { text?: unknown } | null = messages.length
      ? JSON.parse(messages.at(-1)!.payloadJson)
      : null;
    const tail = String(last?.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const recap = messages.length
      ? `${messages.length} message${messages.length === 1 ? '' : 's'}${tail ? ` · ${tail.length > 80 ? `${tail.slice(0, 77).trimEnd()}…` : tail}` : ''}`
      : null;
    const marker = store.journalAppend(
      chatId,
      'chapter_closed',
      { episodeId: id, reason, recap },
      { episodeId: id },
    );
    const changed = store.db
      .prepare(
        "UPDATE episodes SET status='closed', endEntryId=?, closedAt=?, recap=?, revision=revision+1 WHERE id=? AND revision=?",
      )
      .run(marker.id, Date.now(), recap, id, expectedRevision);
    if (!changed.changes) throw new Error('Chapter changed. Refresh and try again.');
    return store.episode(chatId, id)!;
  });
}
