import type { DatabaseSync } from 'node:sqlite';

export const JOURNAL_RETENTION_DAYS = 365;
const DAY = 86_400_000;

export type JournalSweep = { pruned: number; more: boolean; cutoff: number };
type JournalSweepOptions = {
  now?: number;
  batch?: number;
  maxBatches?: number;
  log?: ((line: string) => void) | null;
};

export function sweepJournal(
  db: DatabaseSync,
  { now = Date.now(), batch = 500, maxBatches = 10, log = null }: JournalSweepOptions = {},
): JournalSweep {
  const cutoff = now - JOURNAL_RETENTION_DAYS * DAY;
  const result: JournalSweep = { pruned: 0, more: false, cutoff };
  if (!Number.isSafeInteger(now) || now <= 0) return result;
  db.exec('CREATE INDEX IF NOT EXISTS journal_created ON journal_entries(createdAt)');
  const due = db.prepare(
    `SELECT e.id AS id FROM journal_entries e
     WHERE e.createdAt<? AND e.seq<(SELECT MAX(seq) FROM journal_entries WHERE chatId=e.chatId)
     ORDER BY e.createdAt, e.id LIMIT ?`,
  );
  for (let round = 0; round < maxBatches; round++) {
    const ids = (due.all(cutoff, batch) as { id: string }[]).map((row) => row.id);
    if (!ids.length) break;
    const marks = ids.map(() => '?').join(',');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT OR IGNORE INTO journal_pruned(id,chatId,prunedAt)
         SELECT id,chatId,? FROM journal_entries WHERE id IN (${marks})`,
      ).run(now, ...ids);
      db.prepare(`DELETE FROM journal_fts WHERE entry_id IN (${marks})`).run(...ids);
      db.prepare(`DELETE FROM journal_entries WHERE id IN (${marks})`).run(...ids);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    result.pruned += ids.length;
    if (ids.length < batch) break;
    if (round === maxBatches - 1) result.more = true;
  }
  if (log && result.pruned)
    log(
      `Journal retention: removed ${result.pruned} entries older than ${JOURNAL_RETENTION_DAYS} days${result.more ? '; more are due and go on the next run' : ''}.`,
    );
  return result;
}

export function journalPrunedAt(db: DatabaseSync, chatId: string, id: string): number | null {
  const row = db
    .prepare('SELECT prunedAt FROM journal_pruned WHERE id=? AND chatId=?')
    .get(id, chatId) as { prunedAt: number } | undefined;
  return row?.prunedAt ?? null;
}

export const prunedWords = (prunedAt: number) =>
  `That part of the conversation was removed on ${new Date(prunedAt).toISOString().slice(0, 10)}, after the one-year retention window. Only the fact that it existed is kept.`;
