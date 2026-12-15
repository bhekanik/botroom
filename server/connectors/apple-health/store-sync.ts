import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CanonicalHealthSample, SyncChangePageInput, SyncPageOutcome } from './types.ts';

function payloadHash(page: SyncChangePageInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        deviceId: page.deviceId,
        sampleType: page.sampleType,
        expectedAnchor: page.expectedAnchor ?? null,
        newAnchor: page.newAnchor ?? null,
        samples: page.samples.map((s) => s.sampleUuid),
        deletedUuids: page.deletedUuids ?? [],
      }),
    )
    .digest('hex');
}

export function upsertSamplesInternal(
  db: DatabaseSync,
  account: string,
  samples: readonly CanonicalHealthSample[],
  nowMs: number,
): { inserted: number; updated: number } {
  let inserted = 0;
  let updated = 0;
  const isDeleted = db.prepare(
    'SELECT 1 FROM apple_health_deletions WHERE account = ? AND sample_uuid = ?',
  );
  const existingStmt = db.prepare(
    'SELECT value, start_at, end_at, category_value FROM apple_health_samples WHERE account = ? AND sample_uuid = ?',
  );
  const upsertStmt = db.prepare(
    `INSERT INTO apple_health_samples (
      account, sample_uuid, type, sample_class, start_at, end_at, value, unit,
      category_value, workout_json, source_bundle, source_name, device_name, tz_offset_min, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account, sample_uuid) DO UPDATE SET
      type = excluded.type,
      sample_class = excluded.sample_class,
      start_at = excluded.start_at,
      end_at = excluded.end_at,
      value = excluded.value,
      unit = excluded.unit,
      category_value = excluded.category_value,
      workout_json = excluded.workout_json,
      source_bundle = excluded.source_bundle,
      source_name = excluded.source_name,
      device_name = excluded.device_name,
      tz_offset_min = excluded.tz_offset_min,
      updated_at = excluded.updated_at`,
  );

  for (const s of samples) {
    if (isDeleted.get(account, s.sampleUuid)) continue;
    const existing = existingStmt.get(account, s.sampleUuid) as
      | { value: number; start_at: number; end_at: number; category_value: number | null }
      | undefined;
    if (
      existing &&
      existing.value === s.value &&
      existing.start_at === s.startAt &&
      existing.end_at === s.endAt &&
      (existing.category_value ?? null) === (s.categoryValue ?? null)
    ) {
      continue;
    }
    upsertStmt.run(
      account,
      s.sampleUuid,
      s.type,
      s.sampleClass,
      s.startAt,
      s.endAt,
      s.value,
      s.unit,
      s.categoryValue ?? null,
      s.workout ? JSON.stringify(s.workout) : null,
      s.sourceBundleId ?? null,
      s.sourceName ?? null,
      s.deviceName ?? null,
      s.tzOffsetMinutes ?? null,
      nowMs,
    );
    if (existing) updated += 1;
    else inserted += 1;
  }
  return { inserted, updated };
}

function applyDeletionsInternal(
  db: DatabaseSync,
  account: string,
  uuids: readonly string[],
  nowMs: number,
): number {
  let deleted = 0;
  const insertTombstone = db.prepare(
    'INSERT OR IGNORE INTO apple_health_deletions (account, sample_uuid, deleted_at) VALUES (?, ?, ?)',
  );
  const deleteSample = db.prepare(
    'DELETE FROM apple_health_samples WHERE account = ? AND sample_uuid = ?',
  );
  for (const uuid of uuids) {
    insertTombstone.run(account, uuid, nowMs);
    const res = deleteSample.run(account, uuid);
    if (Number(res.changes) > 0) deleted += 1;
  }
  return deleted;
}

export function commitChangePageTx(
  db: DatabaseSync,
  account: string,
  page: SyncChangePageInput,
  nowMs: number,
): SyncPageOutcome {
  const hash = payloadHash(page);
  const receipt = db
    .prepare(
      'SELECT payload_hash FROM apple_health_sync_receipts WHERE account = ? AND operation_id = ?',
    )
    .get(account, page.operationId) as { payload_hash?: string } | undefined;

  const checkpoint = db
    .prepare(
      `SELECT anchor FROM apple_health_sync_checkpoints
       WHERE account = ? AND device_id = ? AND sample_type = ?`,
    )
    .get(account, page.deviceId, page.sampleType) as { anchor?: string | null } | undefined;
  const currentAnchor = checkpoint?.anchor ?? null;

  if (receipt?.payload_hash === hash) {
    return {
      sampleType: page.sampleType,
      operationId: page.operationId,
      status: 'duplicate',
      inserted: 0,
      updated: 0,
      deleted: 0,
      currentAnchor,
    };
  }

  if (page.expectedAnchor !== undefined && (page.expectedAnchor ?? null) !== currentAnchor) {
    return {
      sampleType: page.sampleType,
      operationId: page.operationId,
      status: 'conflict',
      inserted: 0,
      updated: 0,
      deleted: 0,
      currentAnchor,
    };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const counts = upsertSamplesInternal(db, account, page.samples, nowMs);
    const deleted = applyDeletionsInternal(db, account, page.deletedUuids ?? [], nowMs);

    if (page.newAnchor !== undefined) {
      db.prepare(
        `INSERT INTO apple_health_sync_checkpoints (account, device_id, sample_type, anchor, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account, device_id, sample_type) DO UPDATE SET
           anchor = excluded.anchor,
           updated_at = excluded.updated_at`,
      ).run(account, page.deviceId, page.sampleType, page.newAnchor, nowMs);
    }

    db.prepare(
      `INSERT OR REPLACE INTO apple_health_sync_receipts (account, operation_id, payload_hash, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(account, page.operationId, hash, nowMs);

    db.exec('COMMIT');
    return {
      sampleType: page.sampleType,
      operationId: page.operationId,
      status: 'committed',
      inserted: counts.inserted,
      updated: counts.updated,
      deleted,
      currentAnchor: page.newAnchor !== undefined ? page.newAnchor : currentAnchor,
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
