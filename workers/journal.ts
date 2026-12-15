import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type JournalJobRow = {
  id: string;
  generation: number;
  status: string;
  result: string | null;
  sequence: number;
  acked: number;
  events_truncated: number;
};
type RetiredJobRow = {
  id: string;
  generation: number;
  originalStatus: string;
  resultHash: string;
  result: string | null;
};
export type RetiredReceipt = {
  id: string;
  generation: number;
  detail: boolean;
  status: string;
  result: unknown;
};
export type JournalStatus = {
  retainedOperations: number;
  compactedReceipts: number;
  unacknowledged: number;
  needsReview: number;
  acknowledgedHistoryLimit: number;
};
type CountRow = { n: number };

const KEEP_ACKNOWLEDGED = 256;

export const RECEIPT_STATES = Object.freeze({
  absent: 'No row and no tombstone. The ID was never seen, so a first execute may run.',
  retained:
    'A journal row holds the receipt, its progress and its result. It stays until acknowledged and old.',
  retired: 'A tombstone that kept its result. Written when work was refused before it started.',
  compacted:
    'A tombstone whose detail was removed after acknowledgement. It reports needs_review and never runs again.',
});
export type ReceiptState = keyof typeof RECEIPT_STATES;

export const COMPACTABLE_STATUSES = Object.freeze(['completed', 'failed', 'cancelled'] as const);

export function receiptState(
  row: JournalJobRow | null | undefined,
  retired: RetiredReceipt | null | undefined,
): ReceiptState {
  if (retired) return retired.detail ? 'retired' : 'compacted';
  return row ? 'retained' : 'absent';
}

export class JournalRetention {
  declare db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS retired_jobs (
      id TEXT PRIMARY KEY, generation INTEGER NOT NULL, originalStatus TEXT NOT NULL,
      resultHash TEXT NOT NULL, result TEXT
    ); CREATE INDEX IF NOT EXISTS jobs_retention ON jobs(acked,status);
    CREATE TABLE IF NOT EXISTS native_leases (jobId TEXT PRIMARY KEY,witness TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS native_cursors (jobId TEXT NOT NULL,cursor TEXT NOT NULL,progress TEXT NOT NULL,PRIMARY KEY(jobId,cursor));`);
  }

  retired(id: string): RetiredReceipt | null {
    const row = this.db.prepare('SELECT * FROM retired_jobs WHERE id=?').get(id) as
      | RetiredJobRow
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      generation: row.generation,
      detail: Boolean(row.result),
      status: row.result ? row.originalStatus : 'needs_review',
      result: row.result
        ? JSON.parse(row.result)
        : {
            retired: true,
            originalStatus: row.originalStatus,
            resultHash: row.resultHash,
            error:
              'This operation already settled and was acknowledged. Its worker receipt was compacted; inspect coordinator history. It will not run again.',
          },
    };
  }

  recordNotStarted(id: string, generation: number, status: string, result: unknown) {
    const serialized = JSON.stringify(result);
    this.db
      .prepare('INSERT INTO retired_jobs VALUES (?,?,?,?,?)')
      .run(
        id,
        generation,
        status,
        createHash('sha256').update(serialized).digest('hex'),
        serialized,
      );
    return this.retired(id) as RetiredReceipt;
  }

  compact(activeId = '') {
    const rows = this.db
      .prepare(`SELECT id,generation,status,result FROM jobs
      WHERE acked=1 AND status IN (${COMPACTABLE_STATUSES.map((status) => `'${status}'`).join(',')}) AND id<>?
      AND NOT EXISTS (SELECT 1 FROM approvals WHERE job_id=jobs.id AND decision IS NULL)
      ORDER BY rowid DESC LIMIT -1 OFFSET ?`)
      .all(activeId, KEEP_ACKNOWLEDGED) as Pick<
      JournalJobRow,
      'id' | 'generation' | 'status' | 'result'
    >[];
    if (!rows.length) return 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const save = this.db.prepare('INSERT INTO retired_jobs VALUES (?,?,?,?,NULL)');
      for (const row of rows) {
        save.run(
          row.id,
          row.generation,
          row.status,
          createHash('sha256')
            .update(row.result || 'null')
            .digest('hex'),
        );
        this.db.prepare('DELETE FROM events WHERE job_id=?').run(row.id);
        this.db.prepare('DELETE FROM native_cursors WHERE jobId=?').run(row.id);
        this.db.prepare('DELETE FROM native_leases WHERE jobId=?').run(row.id);
        this.db.prepare('DELETE FROM approvals WHERE job_id=?').run(row.id);
        this.db.prepare('DELETE FROM jobs WHERE id=?').run(row.id);
      }
      this.db.exec('COMMIT');
      return rows.length;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  status(): JournalStatus {
    return {
      retainedOperations: (this.db.prepare('SELECT count(*) AS n FROM jobs').get() as CountRow).n,
      compactedReceipts: (
        this.db.prepare('SELECT count(*) AS n FROM retired_jobs').get() as CountRow
      ).n,
      unacknowledged: (
        this.db.prepare('SELECT count(*) AS n FROM jobs WHERE acked=0').get() as CountRow
      ).n,
      needsReview: (
        this.db
          .prepare("SELECT count(*) AS n FROM jobs WHERE status='needs_review'")
          .get() as CountRow
      ).n,
      acknowledgedHistoryLimit: KEEP_ACKNOWLEDGED,
    };
  }
}
