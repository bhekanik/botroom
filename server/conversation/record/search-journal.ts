import { JOURNAL_KINDS_OF, searchKindOf } from '../../store/index.ts';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { VisibleIds } from '../../access/index.ts';
import { SEARCH_LIMITS, snippetOf } from './search-input.ts';
import type {
  SearchFilters,
  SearchHit,
  JournalRowFilters,
  JournalHitRow,
  MessagePayload,
} from './search-input.ts';
const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function createJournalSearch(db: DatabaseSync) {
  function visibleDesks({ chats }: VisibleIds, botId: string | null = null) {
    const desks = new Map<string, string>();
    for (const row of db
      .prepare("SELECT t.chatId, t.botId FROM threads t WHERE t.kind='desk'")
      .all() as Array<{ chatId: string; botId: string }>) {
      if (chats.has(row.chatId) && (!botId || row.botId === botId))
        desks.set(row.chatId, row.botId);
    }
    return desks;
  }

  function journalHits(
    seen: VisibleIds,
    filters: SearchFilters,
    terms: string[],
    match: string,
  ): SearchHit[] {
    const wanted = new Set(
      filters.kinds
        ? filters.kinds.flatMap(
            (kind) => (JOURNAL_KINDS_OF as Record<string, string[] | undefined>)[kind] ?? [],
          )
        : Object.values(JOURNAL_KINDS_OF).flat(),
    );
    if (!wanted.size) return [];
    const desks = visibleDesks(seen, filters.bot);
    if (!desks.size) return [];
    return journalRows([...desks.keys()], match, wanted, filters)
      .map((row) => ({ ...row, botId: desks.get(row.chatId) }))
      .map((row) => toJournalResult(row, terms));
  }

  function journalRows(
    chatIds: string[],
    match: string,
    kinds: Set<string>,
    {
      from = null,
      to = null,
      person = null,
      artifact = null,
      exceptRun = null,
    }: JournalRowFilters = {},
    limit: number = SEARCH_LIMITS.candidates,
  ) {
    const where = [
      'journal_fts MATCH ?',
      `journal_fts.chat_id IN (${marks(chatIds)})`,
      `journal_fts.kind IN (${marks([...kinds])})`,
    ];
    const args: SQLInputValue[] = [match, ...chatIds, ...kinds];
    if (from !== null) {
      where.push('e.createdAt>=?');
      args.push(from);
    }
    if (to !== null) {
      where.push('e.createdAt<=?');
      args.push(to);
    }
    if (person) {
      where.push('e.authorId=?');
      args.push(person);
    }
    if (artifact) {
      where.push('e.artifactId=?');
      args.push(artifact);
    }
    if (exceptRun) {
      where.push('(e.runId IS NULL OR e.runId<>?)');
      args.push(exceptRun);
    }
    return db
      .prepare(`SELECT e.id AS entryId, journal_fts.chat_id AS chatId, e.kind, e.runId, e.createdAt, e.authorKind, e.payloadJson,
        journal_fts.text AS text, bm25(journal_fts, 0, 0, 0, 1.0) AS score
      FROM journal_fts JOIN journal_entries e ON e.id=journal_fts.entry_id
      WHERE ${where.join(' AND ')} ORDER BY score LIMIT ?`)
      .all(...args, limit) as JournalHitRow[];
  }

  function toJournalResult(row: JournalHitRow & { botId?: string }, terms: string[]): SearchHit {
    let payload: MessagePayload = {};
    try {
      payload = JSON.parse(row.payloadJson);
    } catch {}
    return {
      score: -row.score,
      at: row.createdAt,
      runId: row.runId,
      result: {
        kind: searchKindOf(row.kind),
        botId: row.botId ?? null,
        chatId: row.chatId,
        date: new Date(row.createdAt).toISOString(),
        role: row.kind === 'message' ? (payload.role === 'bot' ? 'bot' : 'person') : null,
        snippet: snippetOf(row.text, terms),
        citation: `journal:${row.entryId}`,
        anchor: `entry-${row.entryId}`,
        compactionId: null,
      },
    };
  }

  return { journalHits, journalRows, toJournalResult };
}
