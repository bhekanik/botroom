import {
  SEARCH_KINDS,
  SEARCH_LIMITS,
  SearchError,
  buildMatch,
  snippetOf,
  parseSearchInput,
} from './search-input.ts';
import type {
  SearchInput,
  SearchFilters,
  SearchHit,
  KnowledgeNote,
  SearchDeps,
  ToolChat,
  KnowledgeHitRow,
  RecordHitRow,
  JournalReadRow,
  CountRow,
  MessagePayload,
} from './search-input.ts';
export {
  SEARCH_KINDS,
  SEARCH_LIMITS,
  SearchError,
  buildMatch,
  snippetOf,
  parseSearchInput,
} from './search-input.ts';
export type { SearchInput, SearchFilters, SearchResult, SearchDeps } from './search-input.ts';
import { createSearchIndex, installRecordTriggers } from './search-index.ts';
import { createJournalSearch } from './search-journal.ts';
import { JOURNAL_KINDS_OF, journalPrunedAt, journalText, prunedWords } from '../../store/index.ts';
import { sensitive } from '../../trust/index.ts';
import type { SQLInputValue } from 'node:sqlite';

import type { VisibleIds } from '../../access/index.ts';

export type Search = ReturnType<typeof createSearch>;

const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function createSearch({
  store,
  knowledge,
  compactions,
  privacy,
  now = Date.now,
}: SearchDeps) {
  const db = store.db;
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS records_fts USING fts5(
      kind UNINDEXED, ref UNINDEXED, bot_id UNINDEXED, account UNINDEXED, chat_id UNINDEXED, at UNINDEXED, title, body,
      tokenize = 'unicode61 remove_diacritics 2');
    -- Outcome measures (docs/blueprint/27-doctor-observability-and-evals.md "Time to find"): that a search opened and a result
    -- was opened, and the time between. Never the query text. Content, like the conversations it concerns.
    CREATE TABLE IF NOT EXISTS search_events(
      id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, session TEXT NOT NULL, event TEXT NOT NULL,
      kind TEXT, elapsedMs INTEGER, at INTEGER NOT NULL, UNIQUE(account, session, event));`);
  installRecordTriggers(db);
  const { reindex, reindexStale } = createSearchIndex(store, knowledge);
  const { journalHits, journalRows, toJournalResult } = createJournalSearch(db);

  const botName = (id: string | null) => {
    try {
      return store.bot(id as string).name;
    } catch {
      return null;
    }
  };

  function knowledgeHits(
    account: string,
    seen: VisibleIds,
    filters: SearchFilters,
    terms: string[],
    match: string,
  ): SearchHit[] {
    if (filters.kinds && !filters.kinds.includes('knowledge')) return [];
    if (filters.person || filters.artifact) return [];
    const bots = [...seen.bots].filter((id) => !filters.bot || id === filters.bot);
    if (!bots.length) return [];
    const rows = db
      .prepare(`SELECT id, bot_id AS botId, bm25(knowledge_fts, 0, 0, 8.0, 4.0, 1.0) AS score, title, tags, body
      FROM knowledge_fts WHERE knowledge_fts MATCH ? AND bot_id IN (${marks(bots)}) ORDER BY score LIMIT ?`)
      .all(match, ...bots, SEARCH_LIMITS.candidates * 3) as KnowledgeHitRow[];
    const hits: SearchHit[] = [];
    for (const row of rows) {
      const record = db.prepare('SELECT record FROM knowledge_index WHERE id=?').get(row.id) as
        | { record: string }
        | undefined;
      const note = record ? (JSON.parse(record.record) as KnowledgeNote | null) : null;
      if (
        !note ||
        note.status !== 'active' ||
        !privacy.notePermitted(note, { account }) ||
        sensitive(JSON.stringify(note))
      )
        continue;
      const at = Date.parse(note.observed);
      if ((filters.from !== null && at < filters.from) || (filters.to !== null && at > filters.to))
        continue;
      hits.push({
        score: -row.score,
        at,
        result: {
          kind: 'knowledge',
          botId: note.botId,
          chatId: null,
          date: note.observed,
          role: null,
          snippet: snippetOf(`${row.title}\n${row.body}`, terms),
          citation: `knowledge:${note.id}@${note.revision}`,
          anchor: null,
          compactionId: null,
        },
      });
      if (hits.length >= SEARCH_LIMITS.candidates) break;
    }
    return hits;
  }

  function recordHits(
    account: string,
    seen: VisibleIds,
    filters: SearchFilters,
    terms: string[],
    match: string,
  ): SearchHit[] {
    const recordKinds = ['work_item', 'artifact', 'constraint', 'proposal'].filter(
      (kind) => !filters.kinds || filters.kinds.includes(kind),
    );
    if (!recordKinds.length) return [];
    const where = ['records_fts MATCH ?', 'account=?', `kind IN (${marks(recordKinds)})`];
    const args: SQLInputValue[] = [match, account, ...recordKinds];
    if (filters.bot) {
      where.push('bot_id=?');
      args.push(filters.bot);
    }
    if (filters.person && filters.person !== account) return [];
    if (filters.artifact) {
      where.push("kind='artifact' AND ref=?");
      args.push(filters.artifact);
    }
    if (filters.from !== null) {
      where.push('CAST(at AS INTEGER)>=?');
      args.push(filters.from);
    }
    if (filters.to !== null) {
      where.push('CAST(at AS INTEGER)<=?');
      args.push(filters.to);
    }
    const rows = db
      .prepare(`SELECT kind, ref, bot_id AS botId, chat_id AS chatId, CAST(at AS INTEGER) AS at, title, body, bm25(records_fts, 0, 0, 0, 0, 0, 0, 8.0, 1.0) AS score
      FROM records_fts WHERE ${where.join(' AND ')} ORDER BY score LIMIT ?`)
      .all(...args, SEARCH_LIMITS.candidates) as RecordHitRow[];
    return rows
      .filter((row) => seen.bots.has(row.botId))
      .map((row) => ({
        score: -row.score,
        at: row.at,
        result: {
          kind: row.kind,
          botId: row.botId,
          chatId: row.chatId ?? null,
          date: new Date(row.at).toISOString(),
          role: null,
          snippet: snippetOf(
            row.title === row.body ? row.body : `${row.title}\n${row.body}`,
            terms,
          ),
          citation: `${row.kind === 'work_item' ? 'work' : row.kind}:${row.ref}`,
          anchor: null,
          compactionId: null,
        },
      }));
  }

  function merge(groups: SearchHit[][], limit: number) {
    const kept: Array<SearchHit & { relevance: number }> = [];
    for (const hits of groups) {
      const best = Math.max(...hits.map((hit) => hit.score), 0);
      if (best <= 0) continue;
      for (const hit of hits)
        if (hit.score >= SEARCH_LIMITS.floor * best)
          kept.push({ ...hit, relevance: hit.score / best });
    }
    return kept.sort((a, b) => b.relevance - a.relevance || b.at - a.at).slice(0, limit);
  }

  function attachCompactions(hits: SearchHit[]) {
    const covered = compactions.coveringRuns(hits.map((hit) => hit.runId));
    return hits.map(({ result, runId }) => ({
      ...result,
      botName: botName(result.botId),
      compactionId: runId ? (covered.get(runId) ?? null) : null,
    }));
  }

  function run<Result>(statement: () => Result): Result {
    try {
      return statement();
    } catch (error) {
      if (error instanceof SearchError) throw error;
      try {
        reindex();
        return statement();
      } catch {
        throw new SearchError(
          'Search is unavailable for a moment; the index is rebuilding.',
          'unavailable',
        );
      }
    }
  }

  function deskOf(chat: ToolChat, tool: string) {
    const thread = store.thread(chat.id);
    if (
      !thread ||
      !['desk', 'task'].includes(thread.kind) ||
      typeof thread.audience !== 'string' ||
      !thread.audience.startsWith('account:')
    ) {
      throw new SearchError(
        `${tool} reads your own conversation with the person you are working for. This thread has none.`,
        'refused',
      );
    }
    return store.deskFor(chat.botId, thread.audience);
  }

  return {
    reindex,
    reindexStale,

    query(account: string, input?: SearchInput) {
      const filters = parseSearchInput(input);
      const { match, terms } = buildMatch(filters.query);
      if (!match) return { query: filters.query, results: [] };
      return run(() => {
        const seen = privacy.visible(account);
        const hits = merge(
          [
            journalHits(seen, filters, terms, match),
            knowledgeHits(account, seen, filters, terms, match),
            recordHits(account, seen, filters, terms, match),
          ],
          filters.limit,
        );
        return { query: filters.query, results: attachCompactions(hits) };
      });
    },

    readForBot(
      chat: ToolChat,
      { entry, before = 5, after = 5 }: { entry?: unknown; before?: unknown; after?: unknown } = {},
    ) {
      const desk = deskOf(chat, 'journal_read');
      const id = String(entry ?? '').replace(/^journal:/, '');
      const kinds = Object.values(JOURNAL_KINDS_OF).flat();
      const centre =
        desk && id
          ? (db
              .prepare(
                `SELECT seq FROM journal_entries WHERE id=? AND chatId=? AND kind IN (${marks(kinds)})`,
              )
              .get(id, desk.id, ...kinds) as { seq: number } | undefined)
          : null;
      if (!centre) {
        const prunedAt = desk && id ? journalPrunedAt(db, desk.id, id) : null;
        throw new SearchError(
          prunedAt
            ? prunedWords(prunedAt)
            : 'That entry is not in your conversation with this person. Use a citation that journal_search returned.',
          'not_found',
        );
      }
      const count = (value: unknown) =>
        Number.isSafeInteger(value)
          ? Math.min(Math.max(value as number, 0), SEARCH_LIMITS.readEntries - 1)
          : 5;
      const [back, forward] = [count(before), count(after)];
      const forwardRoom = Math.min(forward, SEARCH_LIMITS.readEntries - 1 - back);
      const columns = 'id, seq, kind, createdAt, payloadJson';
      const rows = (
        [
          ...db
            .prepare(
              `SELECT ${columns} FROM journal_entries WHERE chatId=? AND seq<=? AND kind IN (${marks(kinds)}) ORDER BY seq DESC LIMIT ?`,
            )
            .all(desk!.id, centre.seq, ...kinds, back + 1)
            .reverse(),
          ...db
            .prepare(
              `SELECT ${columns} FROM journal_entries WHERE chatId=? AND seq>? AND kind IN (${marks(kinds)}) ORDER BY seq LIMIT ?`,
            )
            .all(desk!.id, centre.seq, ...kinds, forwardRoom),
        ] as JournalReadRow[]
      ).map((row) => {
        let payload: MessagePayload = {};
        try {
          payload = JSON.parse(row.payloadJson);
        } catch {}
        const text = journalText(row.kind, payload);
        return {
          seq: row.seq,
          citation: `journal:${row.id}`,
          kind: row.kind,
          role: row.kind === 'message' ? (payload.role === 'bot' ? 'bot' : 'person') : null,
          date: new Date(row.createdAt).toISOString(),
          text:
            text.length > SEARCH_LIMITS.readEntryChars
              ? `${text.slice(0, SEARCH_LIMITS.readEntryChars)}…`
              : text,
        };
      });
      const at = rows.findIndex((row) => row.seq === centre.seq);
      let [from, to] = [0, rows.length - 1],
        total = rows.reduce((sum, row) => sum + row.text.length, 0);
      while (total > SEARCH_LIMITS.readChars && from < to) {
        if (at - from > to - at) total -= rows[from++]!.text.length;
        else total -= rows[to--]!.text.length;
      }
      const kept = rows.slice(from, to + 1);
      const beyond = (comparison: string, seq: number) =>
        !!db
          .prepare(
            `SELECT 1 FROM journal_entries WHERE chatId=? AND seq${comparison}? AND kind IN (${marks(kinds)}) LIMIT 1`,
          )
          .get(desk!.id, seq, ...kinds);
      return {
        entries: kept.map(({ seq, ...row }) => row),
        hasEarlier: beyond('<', kept[0]!.seq),
        hasLater: beyond('>', kept.at(-1)!.seq),
      };
    },

    forBot(
      chat: ToolChat,
      {
        query,
        limit = SEARCH_LIMITS.toolEntries,
        exceptRun = null,
      }: { query?: unknown; limit?: number; exceptRun?: string | null } = {},
    ) {
      const desk = deskOf(chat, 'journal_search');
      const { match, terms } = buildMatch(query);
      if (!desk || !match) return [];
      const count = Number.isSafeInteger(limit)
        ? Math.min(Math.max(limit, 1), SEARCH_LIMITS.toolEntries)
        : SEARCH_LIMITS.toolEntries;
      return run(() => {
        const kinds = new Set(Object.values(JOURNAL_KINDS_OF).flat());
        const hits = merge(
          [
            journalRows([desk.id], match, kinds, { exceptRun }).map((row) =>
              toJournalResult({ ...row, botId: chat.botId }, terms),
            ),
          ],
          count,
        );
        return attachCompactions(hits).map((result) => ({
          citation: result.citation,
          kind: result.kind,
          role: result.role,
          date: result.date,
          compactionId: result.compactionId,
          text: snippetOf(result.snippet, terms, {
            min: 0,
            target: SEARCH_LIMITS.toolChars,
            max: SEARCH_LIMITS.toolChars,
          }).slice(0, SEARCH_LIMITS.toolChars),
        }));
      });
    },

    event(account: string, input: unknown) {
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some((key) => !['session', 'event', 'kind'].includes(key))
      )
        throw new SearchError('Unsupported search event.');
      const { session, event, kind } = input as { session?: unknown; event: string; kind?: string };
      if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(session))
        throw new SearchError('session is 8 to 80 letters, digits, - or _.');
      if (!['opened', 'result_opened'].includes(event))
        throw new SearchError('event is opened or result_opened.');
      if (kind !== undefined && (event !== 'result_opened' || !SEARCH_KINDS.includes(kind)))
        throw new SearchError('kind is the kind of the result that was opened.');
      const at = now();
      const opened =
        event === 'result_opened'
          ? (db
              .prepare(
                "SELECT at FROM search_events WHERE account=? AND session=? AND event='opened'",
              )
              .get(account, session) as { at: number } | undefined)
          : null;
      db.prepare(
        'INSERT OR IGNORE INTO search_events(account,session,event,kind,elapsedMs,at) VALUES (?,?,?,?,?,?)',
      ).run(account, session, event, kind ?? null, opened ? Math.max(0, at - opened.at) : null, at);
      return { recorded: true };
    },

    timeToFind(account: string) {
      const opened = (
        db
          .prepare("SELECT COUNT(*) AS n FROM search_events WHERE account=? AND event='opened'")
          .get(account) as CountRow
      ).n;
      const times = (
        db
          .prepare(
            "SELECT elapsedMs FROM search_events WHERE account=? AND event='result_opened' AND elapsedMs IS NOT NULL ORDER BY elapsedMs",
          )
          .all(account) as Array<{ elapsedMs: number }>
      ).map((row) => row.elapsedMs);
      return {
        searches: opened,
        jumps: times.length,
        medianMs: times.length ? times[Math.floor(times.length / 2)] : null,
      };
    },
  };
}
