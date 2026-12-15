import { randomUUID } from 'node:crypto';
import { deliveryOutcome } from './delivery-reasons.ts';

import type { DatabaseSync } from 'node:sqlite';
import type { DeliveryEnding } from './delivery-reasons.ts';

export type DeliverySource = 'helper' | 'schedule' | 'wake' | 'delegate';

export type DeliveryReceiptInput = DeliveryEnding & {
  source: DeliverySource;
  sourceId: string;
  chatId?: string | null;
  targetEntryId?: string | null;
  now: number;
};

export function ensureDeliveryReceipts(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS delivery_receipts(
    id TEXT PRIMARY KEY, chatId TEXT, targetEntryId TEXT, source TEXT NOT NULL, sourceId TEXT NOT NULL, result TEXT, failure TEXT, createdAt INTEGER NOT NULL,
    UNIQUE(source, sourceId))`);
  const have = new Set(
    (db.prepare('PRAGMA table_info(delivery_receipts)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  for (const name of ['outcome', 'reasonCode'])
    if (!have.has(name)) db.exec(`ALTER TABLE delivery_receipts ADD COLUMN ${name} TEXT`);
  db.exec('CREATE INDEX IF NOT EXISTS delivery_receipts_created ON delivery_receipts(createdAt)');
}

export function writeDeliveryReceipt(
  db: DatabaseSync,
  {
    source,
    sourceId,
    chatId = null,
    targetEntryId = null,
    result = null,
    failure = null,
    error = null,
    now,
  }: DeliveryReceiptInput,
): void {
  const { outcome, reasonCode } = deliveryOutcome({ result, failure, error });
  db.prepare(
    'INSERT OR IGNORE INTO delivery_receipts (id, chatId, targetEntryId, source, sourceId, result, failure, outcome, reasonCode, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?)',
  ).run(
    randomUUID(),
    chatId,
    targetEntryId,
    source,
    sourceId,
    result,
    failure,
    outcome,
    reasonCode,
    now,
  );
}
