import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../units.ts';
import { WEBHOOK_LIMITS, type WebhookDeliveryRow } from './webhook-schema.ts';

export function recordWebhookDelivery(
  db: DatabaseSync,
  now: Clock,
  input: {
    triggerId: string;
    deliveryKey: string;
    entityKey: string;
    status: 'accepted' | 'filtered' | 'test_captured';
    httpStatus: number;
    headers: Record<string, string>;
    payloadText: string;
    matchReason?: string | null;
    debounceSeconds: number;
  },
): { delivery: WebhookDeliveryRow; duplicate: boolean } {
  const ts = now();
  const id = `whd_${randomUUID().replace(/-/g, '')}`;
  const storedPayload = input.payloadText.slice(0, WEBHOOK_LIMITS.maxStoredPayloadChars);
  const preview = storedPayload.slice(0, 400);
  const processAfter =
    input.status === 'accepted' ? ts + Math.max(0, input.debounceSeconds) * 1000 : ts;
  const processedAt = input.status === 'accepted' ? null : ts;
  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO webhook_deliveries (
        id, triggerId, deliveryKey, entityKey, status, httpStatus, headersJson,
        payloadPreview, payloadJson, matchReason, runId, wakeId, error, receivedAt, processAfter, processedAt
      ) VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?,?,?)`,
    )
    .run(
      id,
      input.triggerId,
      input.deliveryKey,
      input.entityKey,
      input.status,
      input.httpStatus,
      JSON.stringify(input.headers),
      preview,
      storedPayload,
      input.matchReason ?? null,
      ts,
      processAfter,
      processedAt,
    );
  if (!inserted.changes) {
    const existing = db
      .prepare('SELECT * FROM webhook_deliveries WHERE triggerId=? AND deliveryKey=?')
      .get(input.triggerId, input.deliveryKey) as WebhookDeliveryRow;
    return { delivery: existing, duplicate: true };
  }
  if (input.status === 'test_captured') {
    db.prepare(
      'UPDATE webhook_triggers SET lastDeliveryAt=?, testCaptureUntil=NULL, updated=? WHERE id=?',
    ).run(ts, ts, input.triggerId);
  } else {
    db.prepare('UPDATE webhook_triggers SET lastDeliveryAt=?, updated=? WHERE id=?').run(
      ts,
      ts,
      input.triggerId,
    );
  }
  db.prepare(
    `DELETE FROM webhook_deliveries
     WHERE triggerId=? AND id NOT IN (
       SELECT id FROM webhook_deliveries WHERE triggerId=? ORDER BY receivedAt DESC LIMIT ?
     )`,
  ).run(input.triggerId, input.triggerId, WEBHOOK_LIMITS.maxDeliveriesPerTrigger);
  const row = db
    .prepare('SELECT * FROM webhook_deliveries WHERE id=?')
    .get(id) as WebhookDeliveryRow;
  return { delivery: row, duplicate: false };
}

export function claimWebhookBatch(
  db: DatabaseSync,
  triggerId: string,
  entityKey: string,
  now: number,
): WebhookDeliveryRow[] {
  db.exec('BEGIN IMMEDIATE');
  try {
    const batch = db
      .prepare(
        `SELECT * FROM webhook_deliveries
         WHERE triggerId=? AND entityKey=? AND status='accepted' AND processAfter <= ?
         ORDER BY receivedAt ASC`,
      )
      .all(triggerId, entityKey, now) as WebhookDeliveryRow[];
    if (!batch.length) {
      db.exec('COMMIT');
      return [];
    }
    const primary = batch[batch.length - 1]!;
    for (const row of batch) {
      if (row.id === primary.id) {
        db.prepare(`UPDATE webhook_deliveries SET status='dispatched' WHERE id=?`).run(row.id);
      } else {
        db.prepare(
          `UPDATE webhook_deliveries SET status='debounced', matchReason=?, processedAt=? WHERE id=?`,
        ).run(`coalesced_into:${primary.id}`, now, row.id);
      }
    }
    db.exec('COMMIT');
    return batch;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
