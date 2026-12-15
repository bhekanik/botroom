import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../store/index.ts';
import type { PiEntry } from '../record/pi-entry.ts';

export type CompactionStatus =
  (typeof compactionTransitions)[keyof typeof compactionTransitions]['to'];
type CompactionRow = {
  id: string;
  chatId: string;
  reason: string;
  coveredFrom: string | null;
  coveredTo: string | null;
  coveredCount: number;
  keptEntryId: string;
  pinned: string;
  summary: string | null;
  status: CompactionStatus;
  created: number;
  updated: number;
  generation: number;
  auditJson: string | null;
};
export type SummaryScope = { fingerprint: string; readableBy: unknown };
export type CompactionAudit = {
  coveredAt?: { from: number; to: number } | null;
  keptEntries?: number;
  trigger?: string;
  quality?: string;
  reason?: string | null;
  checkpoint?: { decisions: number; constraints: number; openWork: number; identifiers: number };
  summaryText?: SummaryScope;
};
export type CompactionRecord = Omit<CompactionRow, 'pinned' | 'auditJson'> & {
  pinned: unknown;
  audit: Omit<CompactionAudit, 'summaryText'>;
};
export type CompactionClaim = {
  reason?: unknown;
  entries?: readonly PiEntry[];
  firstKept?: string | number | null;
  pinned?: unknown;
};
type SummaryEntry = PiEntry & { head?: string | number };
type EntryPage = (
  query: { minEntryId: number; order: 'ascending' },
  limit: number,
  cursor: unknown,
) => Promise<{ items: SummaryEntry[]; next?: unknown }>;

const COMPACTION_LIMITS = Object.freeze({
  summaryChars: 24_000,
  keep: 5,
  claimLeaseMs: 10 * 60_000,
});

export const compactionTransitions = Object.freeze({
  reserve: Object.freeze({ from: Object.freeze([]), to: 'started' }),
  claim: Object.freeze({
    from: Object.freeze(['started', 'superseded']),
    staleFrom: 'committing',
    to: 'committing',
  }),
  release: Object.freeze({ from: Object.freeze(['committing']), to: 'superseded' }),
  record: Object.freeze({ from: Object.freeze(['started', 'committing']), to: 'recorded' }),
  supersede: Object.freeze({ from: Object.freeze(['started', 'committing']), to: 'superseded' }),
});
const sqlList = (statuses: readonly string[]) => statuses.map((status) => `'${status}'`).join(',');
const WAITING_SQL = sqlList(compactionTransitions.record.from);

const visibleAudit = (json: string | null) => {
  const { summaryText: _summaryText, ...audit } = parseAudit(json);
  return audit;
};

const fingerprintOf = ({
  chatId,
  reason,
  covered,
  firstKept,
}: {
  chatId: string;
  reason: string;
  covered: string[];
  firstKept: string;
}) =>
  createHash('sha256')
    .update(
      [
        'v1',
        chatId,
        reason,
        firstKept,
        covered[0] ?? '',
        covered.at(-1) ?? '',
        String(covered.length),
      ].join('\n'),
    )
    .digest('hex');

const PI_AUTHORED = new Set<string | undefined>(['pi.compaction', 'pi.reset']);

export const piAuthored = (entry: Pick<PiEntry, 'kind'> | null | undefined): boolean =>
  PI_AUTHORED.has(entry?.kind);

export const lastUserEntry = <Entry extends PiEntry>(
  entries: readonly Entry[] = [],
): Entry | undefined =>
  entries.findLast(
    (entry) =>
      !piAuthored(entry) &&
      entry.data?.slice == null &&
      (entry.model ?? []).some((message) => message.role === 'user'),
  );

export async function findSummaryEntry(
  page: EntryPage,
  keptEntryId: string | number,
  { pageSize = 200, maxEntries = 2000 }: { pageSize?: number; maxEntries?: number } = {},
): Promise<SummaryEntry | null> {
  const kept = Number(keptEntryId);
  if (!Number.isSafeInteger(kept)) return null;
  let cursor: unknown,
    seen = 0;
  do {
    const { items, next } = await page({ minEntryId: kept, order: 'ascending' }, pageSize, cursor);
    const found = items.find(
      (entry) => entry.kind === 'pi.compaction' && String(entry.head) === String(keptEntryId),
    );
    if (found) return found;
    seen += items.length;
    cursor = next;
  } while (cursor && seen < maxEntries);
  return null;
}

const textOf = (entry: PiEntry) =>
  (entry.model ?? [])
    .flatMap((message) =>
      typeof message.content === 'string'
        ? [message.content]
        : (message.content ?? []).filter((part) => part.type === 'text').map((part) => part.text),
    )
    .join('\n')
    .trim();

const parseAudit = (json: string | null | undefined): CompactionAudit => {
  try {
    return JSON.parse(json ?? '{}') ?? {};
  } catch {
    return {};
  }
};

function timeSpan(entries: readonly PiEntry[]) {
  const times = entries
    .flatMap((entry) => (entry.model ?? []).map((message) => message.timestamp))
    .filter(Number.isFinite) as number[];
  return times.length ? { from: Math.min(...times), to: Math.max(...times) } : null;
}

function keptIn(
  view: readonly PiEntry[],
  summaryEntry: SummaryEntry,
): Pick<CompactionAudit, 'keptEntries'> {
  const kept = Number(summaryEntry.head),
    summary = Number(summaryEntry.id);
  if (!Number.isSafeInteger(kept) || !Number.isSafeInteger(summary)) return {};
  const ids = view.map((entry) => Number(entry.id));
  if (!ids.includes(kept) || !ids.includes(summary)) return {};
  return {
    keptEntries: view.filter(
      (entry) =>
        entry.kind !== 'pi.compaction' && Number(entry.id) >= kept && Number(entry.id) < summary,
    ).length,
  };
}

export class Compactions {
  declare store: Pick<Store, 'db'>;
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(store: Pick<Store, 'db'>, { now = Date.now }: { now?: () => number } = {}) {
    this.store = store;
    this.db = store.db;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS compactions(
        id TEXT PRIMARY KEY, chatId TEXT NOT NULL, reason TEXT NOT NULL,
        coveredFrom TEXT, coveredTo TEXT, coveredCount INTEGER NOT NULL, keptEntryId TEXT NOT NULL,
        pinned TEXT NOT NULL, summary TEXT, status TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS compactions_chat ON compactions(chatId, created);
      CREATE INDEX IF NOT EXISTS compactions_waiting ON compactions(chatId) WHERE status IN (${WAITING_SQL});
      -- Which turns a cut covered, so search can say a journal entry now lives in a condensed range (docs/blueprint/06-the-conversation.md).
      -- A journal entry carries its run id; Pi's covered entries name theirs.
      -- Named by chat so deleting a bot or a conversation deletes these rows with its compactions.
      CREATE TABLE IF NOT EXISTS compaction_runs(compactionId TEXT NOT NULL, chatId TEXT NOT NULL, runId TEXT NOT NULL, PRIMARY KEY(compactionId, runId));
      CREATE INDEX IF NOT EXISTS compaction_runs_run ON compaction_runs(runId);`);
    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(compactions)').all() as Array<{ name: string }>).map(
        (column) => column.name,
      ),
    );
    for (const [name, type] of [
      ['generation', 'INTEGER NOT NULL DEFAULT 0'],
      ['auditJson', 'TEXT'],
    ] as const) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE compactions ADD COLUMN ${name} ${type}`);
    }
  }

  claim(
    chatId: string | number | null,
    { reason, entries = [], firstKept, pinned = {} }: CompactionClaim = {},
  ): CompactionRecord | null {
    const idOf = (value: unknown) =>
      (typeof value === 'string' || typeof value === 'number') && String(value) !== ''
        ? String(value)
        : null;
    chatId = idOf(chatId);
    firstKept = idOf(firstKept);
    if (!chatId || !firstKept) return null;
    const covered = entries.map((entry) => idOf(entry.id)).filter(Boolean) as string[];
    const id = fingerprintOf({ chatId, reason: String(reason ?? 'unknown'), covered, firstKept });
    const at = this.now();
    const remember = this.db.prepare(
      'INSERT OR IGNORE INTO compaction_runs(compactionId,chatId,runId) VALUES (?,?,?)',
    );
    const rival = this.db
      .prepare(
        `SELECT 1 FROM compactions WHERE chatId=? AND keptEntryId=? AND id<>? AND status IN ('committing','recorded')`,
      )
      .get(chatId, firstKept, id);
    if (rival) return null;
    const generation =
      (
        this.db.prepare('SELECT COUNT(*) AS n FROM compactions WHERE chatId=?').get(chatId) as {
          n: number;
        }
      ).n + 1;
    this.db
      .prepare(`INSERT OR IGNORE INTO compactions(id,chatId,reason,coveredFrom,coveredTo,coveredCount,keptEntryId,pinned,summary,status,created,updated,generation,auditJson)
      VALUES (?,?,?,?,?,?,?,?,NULL,'${compactionTransitions.reserve.to}',?,?,?,?)`)
      .run(
        id,
        chatId,
        String(reason ?? 'unknown'),
        covered[0] ?? null,
        covered.at(-1) ?? null,
        covered.length,
        firstKept,
        JSON.stringify(pinned),
        at,
        at,
        generation,
        JSON.stringify({ coveredAt: timeSpan(entries) }),
      );
    const claim = compactionTransitions.claim;
    const claimed =
      this.db
        .prepare(
          `UPDATE compactions SET status='${claim.to}',pinned=?,updated=? WHERE id=? AND (status IN (${sqlList(claim.from)}) OR (status='${claim.staleFrom}' AND updated<?))`,
        )
        .run(JSON.stringify(pinned), at, id, at - COMPACTION_LIMITS.claimLeaseMs).changes === 1;
    if (!claimed) return null;
    for (const entry of entries)
      if (entry?.kind === 'botroom.input' && typeof entry.data?.runId === 'string')
        remember.run(id, chatId, entry.data.runId);
    return this.present(
      this.db.prepare('SELECT * FROM compactions WHERE id=?').get(id) as CompactionRow,
    );
  }

  cuts(chatId: string | number): number {
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM compactions WHERE chatId=? AND status IN ('committing','recorded')`,
        )
        .get(String(chatId)) as { n: number }
    ).n;
  }

  release(id: string) {
    const move = compactionTransitions.release;
    this.db
      .prepare(
        `UPDATE compactions SET status='${move.to}',updated=? WHERE id=? AND status IN (${sqlList(move.from)})`,
      )
      .run(this.now(), id);
  }

  summaryScope(chatId: string, fingerprint: string): SummaryScope | undefined {
    const row = this.db
      .prepare(
        "SELECT json_extract(auditJson,'$.summaryText') AS scope FROM compactions WHERE chatId=? AND json_extract(auditJson,'$.summaryText.fingerprint')=? ORDER BY created DESC LIMIT 1",
      )
      .get(chatId, fingerprint) as { scope: string | null } | undefined;
    return row?.scope ? (JSON.parse(row.scope) as SummaryScope) : undefined;
  }

  audited(id: string, found: CompactionAudit) {
    const row = this.db.prepare('SELECT auditJson FROM compactions WHERE id=?').get(id) as
      | Pick<CompactionRow, 'auditJson'>
      | undefined;
    if (!row) return;
    this.db
      .prepare('UPDATE compactions SET auditJson=? WHERE id=?')
      .run(JSON.stringify({ ...parseAudit(row.auditJson), ...found }), id);
  }

  attach(
    chatId: string | number,
    entry: SummaryEntry | null | undefined,
    view: readonly PiEntry[] = [],
  ): CompactionRecord | null {
    chatId = String(chatId);
    if (!entry || entry.kind !== 'pi.compaction') return null;
    const row = this.db
      .prepare(
        `SELECT * FROM compactions WHERE status IN (${WAITING_SQL}) AND keptEntryId=? ORDER BY created DESC LIMIT 1`,
      )
      .get(String(entry.head)) as CompactionRow | undefined;
    if (!row) return null;
    return this.#record(chatId, row.id, entry, view);
  }

  #record(
    chatId: string,
    id: string,
    entry: SummaryEntry,
    view: readonly PiEntry[] = [],
  ): CompactionRecord {
    const summary = textOf(entry).slice(0, COMPACTION_LIMITS.summaryChars);
    const row = this.db.prepare('SELECT auditJson FROM compactions WHERE id=?').get(id) as
      | Pick<CompactionRow, 'auditJson'>
      | undefined;
    const audit = { ...parseAudit(row?.auditJson), ...keptIn(view, entry) };
    const move = compactionTransitions.record;
    this.db
      .prepare(
        `UPDATE compactions SET chatId=?,summary=?,status='${move.to}',updated=?,auditJson=? WHERE id=? AND status IN (${sqlList(move.from)})`,
      )
      .run(chatId, summary, this.now(), JSON.stringify(audit), id);
    return this.present(
      this.db.prepare('SELECT * FROM compactions WHERE id=?').get(id) as CompactionRow,
    );
  }

  stranded(
    chatIds: ReadonlyArray<string | number>,
    entries: readonly PiEntry[] = [],
  ): CompactionRecord[] {
    if (!entries.length) return [];
    const ids = [...new Set(chatIds.map(String))];
    const visible = new Set(entries.map((entry) => String(entry.id)));
    return (
      this.db
        .prepare(
          `SELECT * FROM compactions WHERE status IN (${WAITING_SQL}) AND chatId IN (${ids.map(() => '?').join(',')}) ORDER BY created`,
        )
        .all(...ids) as CompactionRow[]
    )
      .filter((row) => !visible.has(row.keptEntryId))
      .map((row) => this.present(row));
  }

  settle(
    chatId: string | number,
    id: string,
    entry?: SummaryEntry | null,
    expectedUpdated?: number,
  ): CompactionRecord | null {
    chatId = String(chatId);
    const row = this.db
      .prepare(`SELECT * FROM compactions WHERE id=? AND status IN (${WAITING_SQL})`)
      .get(id) as CompactionRow | undefined;
    if (!row) return null;
    if (entry?.kind === 'pi.compaction' && String(entry.head) === row.keptEntryId)
      return this.#record(chatId, id, entry);
    const now = this.now();
    const staleBefore = now - COMPACTION_LIMITS.claimLeaseMs;
    if (expectedUpdated !== undefined && row.updated !== expectedUpdated) return null;
    const supersededByNewer = Boolean(
      this.db
        .prepare(
          `SELECT 1 FROM compactions WHERE chatId IN (?, ?) AND status='recorded' AND id<>? AND (created>? OR (created=? AND generation>?)) LIMIT 1`,
        )
        .get(chatId, row.chatId, id, row.created, row.created, row.generation),
    );
    if (
      !supersededByNewer &&
      row.status === compactionTransitions.claim.to &&
      row.updated >= staleBefore
    )
      return null;
    const move = compactionTransitions.supersede;
    const changed = this.db
      .prepare(
        `UPDATE compactions SET chatId=?,status='${move.to}',updated=? WHERE id=? AND status=? AND updated=? AND (? OR status<>'${compactionTransitions.claim.to}' OR updated<?)`,
      )
      .run(
        chatId,
        now,
        id,
        row.status,
        row.updated,
        supersededByNewer ? 1 : 0,
        staleBefore,
      ).changes;
    if (changed !== 1) return null;
    return this.present(
      this.db.prepare('SELECT * FROM compactions WHERE id=?').get(id) as CompactionRow,
    );
  }

  pending(chatId: string) {
    return Boolean(
      this.db
        .prepare(`SELECT 1 FROM compactions WHERE chatId=? AND status IN (${WAITING_SQL}) LIMIT 1`)
        .get(chatId),
    );
  }
  pendingAny() {
    return Boolean(
      this.db.prepare(`SELECT 1 FROM compactions WHERE status IN (${WAITING_SQL}) LIMIT 1`).get(),
    );
  }

  pendingChats(): Set<string> {
    const rows = this.db
      .prepare(`SELECT DISTINCT chatId FROM compactions WHERE status IN (${WAITING_SQL})`)
      .all();
    return new Set(rows.map(({ chatId }) => String(chatId)));
  }

  observe(chatId: string | number, entries: readonly SummaryEntry[] = []): CompactionRecord | null {
    const attached: CompactionRecord[] = [];
    for (const entry of [...entries].reverse()) {
      const record = this.attach(chatId, entry, entries);
      if (record) attached.push(record);
    }
    return attached[0] ?? null;
  }

  present(row: CompactionRow): CompactionRecord;
  present(row: CompactionRow | undefined): CompactionRecord | null;
  present(row: CompactionRow | undefined): CompactionRecord | null {
    if (!row) return null;
    return {
      id: row.id,
      chatId: row.chatId,
      reason: row.reason,
      coveredFrom: row.coveredFrom,
      coveredTo: row.coveredTo,
      coveredCount: row.coveredCount,
      keptEntryId: row.keptEntryId,
      summary: row.summary,
      status: row.status,
      pinned: JSON.parse(row.pinned),
      created: row.created,
      updated: row.updated,
      generation: row.generation,
      audit: visibleAudit(row.auditJson),
    };
  }

  coveringRuns(runIds: ReadonlyArray<string | null | undefined>): Map<string, string> {
    const covered = new Map<string, string>();
    const ids = [...new Set(runIds.filter((id) => typeof id === 'string'))];
    if (!ids.length) return covered;
    const rows = this.db
      .prepare(`SELECT r.runId, c.id FROM compaction_runs r JOIN compactions c ON c.id=r.compactionId
      WHERE c.status='recorded' AND r.runId IN (${ids.map(() => '?').join(',')}) ORDER BY c.created`)
      .all(...ids) as Array<{ runId: string; id: string }>;
    for (const row of rows) if (!covered.has(row.runId)) covered.set(row.runId, row.id);
    return covered;
  }

  latestRecorded(chatId: string): CompactionRecord | null {
    return this.present(
      this.db
        .prepare(
          "SELECT * FROM compactions WHERE chatId=? AND status='recorded' ORDER BY created DESC, rowid DESC LIMIT 1",
        )
        .get(chatId) as CompactionRow | undefined,
    );
  }

  recent(chatId: string, limit: number = COMPACTION_LIMITS.keep): CompactionRecord[] {
    return (
      this.db
        .prepare('SELECT * FROM compactions WHERE chatId=? ORDER BY created DESC LIMIT ?')
        .all(chatId, limit) as CompactionRow[]
    ).map((row) => this.present(row));
  }
}
