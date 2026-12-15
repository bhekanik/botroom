import { isReasonCode } from '../../contracts/index.ts';
import type { EndingOutcome } from '../../contracts/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { DeliverySource } from './delivery-receipts.ts';

export type EndingSource = DeliverySource | 'job';

export type Ending = {
  source: EndingSource;
  outcome: EndingOutcome;
  reasonCode: string | null;
  failure: string | null;
  provider: string | null;
  at: number;
};

export type DeliveryLine = Omit<Ending, 'source'> & {
  id: string;
  botId: string;
  chatId: string;
  source: DeliverySource;
  subject: string | null;
};

type EndingRow = {
  subject: string;
  at: number;
  outcome: EndingOutcome | null;
  reasonCode: string | null;
  failure: string | null;
  provider: string | null;
};
type JobRow = { subject: string; at: number; status: string; reasonCode: string | null };

const HISTORY_LIMIT = 200;
const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');

function failed(row: EndingRow): boolean {
  return (
    (row.outcome === 'not_accepted' || row.outcome === 'unknown') && row.reasonCode !== 'cancelled'
  );
}

function ending(source: EndingSource, row: EndingRow): Ending {
  return {
    source,
    outcome: row.outcome as EndingOutcome,
    reasonCode: row.reasonCode,
    failure: row.failure,
    provider: row.provider,
    at: row.at,
  };
}

export function workItemEndings(db: DatabaseSync, itemIds: readonly string[]): Map<string, Ending> {
  const found = new Map<string, Ending>();
  if (!itemIds.length) return found;
  const wakes = db
    .prepare(
      `SELECT w.workItemId AS subject, COALESCE(r.createdAt, w.created) AS at, r.outcome, r.reasonCode, r.failure, f.provider
       FROM wake_runs w
       LEFT JOIN delivery_receipts r ON r.source='wake' AND r.sourceId=w.id
       LEFT JOIN run_failures f ON f.runId=w.runId
       WHERE w.workItemId IN (${marks(itemIds)})
         AND w.id=(SELECT x.id FROM wake_runs x WHERE x.workItemId=w.workItemId ORDER BY x.created DESC, x.rowid DESC LIMIT 1)`,
    )
    .all(...itemIds) as EndingRow[];
  const jobs = db
    .prepare(
      `SELECT j.workItem AS subject, j.updated AS at, j.status, j.reasonCode
       FROM execution_jobs j
       WHERE j.workItem IN (${marks(itemIds)}) AND j.status IN ('completed','failed','cancelled','needs_review')
         AND j.id=(SELECT x.id FROM execution_jobs x WHERE x.workItem=j.workItem AND x.status IN ('completed','failed','cancelled','needs_review') ORDER BY x.updated DESC, x.rowid DESC LIMIT 1)`,
    )
    .all(...itemIds) as JobRow[];
  const latest = new Map<string, { at: number; ending: Ending | null }>();
  const consider = (subject: string, at: number, value: Ending | null) => {
    if (!latest.has(subject) || latest.get(subject)!.at < at)
      latest.set(subject, { at, ending: value });
  };
  for (const row of wakes) consider(row.subject, row.at, failed(row) ? ending('wake', row) : null);
  for (const row of jobs) {
    const bad =
      row.status !== 'completed' && isReasonCode(row.reasonCode) && row.reasonCode !== 'cancelled';
    consider(
      row.subject,
      row.at,
      bad
        ? {
            source: 'job',
            outcome: 'not_accepted',
            reasonCode: row.reasonCode,
            failure: null,
            provider: null,
            at: row.at,
          }
        : null,
    );
  }
  for (const [subject, { ending: value }] of latest) if (value) found.set(subject, value);
  return found;
}

export function scheduleEnding(db: DatabaseSync, scheduleId: string): Ending | null {
  const row = db
    .prepare(
      `SELECT s.scheduleId AS subject, COALESCE(r.createdAt, s.created) AS at, r.outcome, r.reasonCode, r.failure, f.provider
       FROM schedule_runs s
       LEFT JOIN delivery_receipts r ON r.source='schedule' AND r.sourceId=s.requestId
       LEFT JOIN run_failures f ON f.runId=s.runId
       WHERE s.scheduleId=? ORDER BY s.created DESC, s.rowid DESC LIMIT 1`,
    )
    .get(scheduleId) as EndingRow | undefined;
  return row && failed(row) ? ending('schedule', row) : null;
}

export function deliveryHistory(db: DatabaseSync, limit = HISTORY_LIMIT): DeliveryLine[] {
  const rows = db
    .prepare(
      `SELECT r.id, c.botId, r.source, r.outcome, r.reasonCode, r.failure, r.createdAt AS at, r.chatId,
         f.provider,
         CASE r.source WHEN 'wake' THEN i.title WHEN 'schedule' THEN sc.prompt END AS subject
       FROM delivery_receipts r
       JOIN chats c ON c.id=r.chatId
       LEFT JOIN wake_runs w ON r.source='wake' AND w.id=r.sourceId
       LEFT JOIN work_items i ON i.id=w.workItemId
       LEFT JOIN schedule_runs s ON r.source='schedule' AND s.requestId=r.sourceId
       LEFT JOIN schedules sc ON sc.id=s.scheduleId
       LEFT JOIN run_failures f ON f.runId=COALESCE(w.runId, s.runId)
       WHERE r.outcome IS NOT NULL
       ORDER BY r.createdAt DESC, r.rowid DESC LIMIT ?`,
    )
    .all(limit) as DeliveryLine[];
  return rows.map((row) => ({ ...row, subject: row.subject ? row.subject.slice(0, 200) : null }));
}

export function attachEndings<Item extends { id: string }>(
  db: DatabaseSync,
  items: Item[],
): (Item & { ending: Ending | null })[] {
  const endings = workItemEndings(
    db,
    items.map((item) => item.id),
  );
  return items.map((item) => ({ ...item, ending: endings.get(item.id) ?? null }));
}
