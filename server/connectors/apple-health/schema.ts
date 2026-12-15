import type { DatabaseSync } from 'node:sqlite';

export function initAppleHealthSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS apple_health_connections (
      account TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      fitness_focus TEXT NOT NULL DEFAULT 'general',
      birth_year INTEGER,
      sex TEXT,
      source_priority_json TEXT NOT NULL DEFAULT '{}',
      webhook_token_hash TEXT,
      webhook_last4 TEXT,
      last_sync_at INTEGER,
      last_sync_source TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ah_conn_webhook
      ON apple_health_connections(webhook_token_hash);

    CREATE TABLE IF NOT EXISTS apple_health_samples (
      account TEXT NOT NULL,
      sample_uuid TEXT NOT NULL,
      type TEXT NOT NULL,
      sample_class TEXT NOT NULL,
      start_at INTEGER NOT NULL,
      end_at INTEGER NOT NULL,
      value REAL NOT NULL,
      unit TEXT NOT NULL,
      category_value INTEGER,
      workout_json TEXT,
      source_bundle TEXT,
      source_name TEXT,
      device_name TEXT,
      tz_offset_min INTEGER,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account, sample_uuid)
    );
    CREATE INDEX IF NOT EXISTS idx_ah_samples_range
      ON apple_health_samples(account, start_at, end_at);
    CREATE INDEX IF NOT EXISTS idx_ah_samples_type_range
      ON apple_health_samples(account, type, start_at);

    CREATE TABLE IF NOT EXISTS apple_health_deletions (
      account TEXT NOT NULL,
      sample_uuid TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (account, sample_uuid)
    );

    CREATE TABLE IF NOT EXISTS apple_health_sync_checkpoints (
      account TEXT NOT NULL,
      device_id TEXT NOT NULL,
      sample_type TEXT NOT NULL,
      anchor TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account, device_id, sample_type)
    );

    CREATE TABLE IF NOT EXISTS apple_health_sync_receipts (
      account TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (account, operation_id)
    );

    CREATE TABLE IF NOT EXISTS apple_health_daily_features (
      account TEXT NOT NULL,
      local_date TEXT NOT NULL,
      timezone TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      computed_at INTEGER NOT NULL,
      PRIMARY KEY (account, local_date)
    );

    CREATE TABLE IF NOT EXISTS apple_health_checkins (
      account TEXT NOT NULL,
      local_date TEXT NOT NULL,
      stress INTEGER,
      soreness INTEGER,
      energy INTEGER,
      mood INTEGER,
      notes TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account, local_date)
    );

    CREATE TABLE IF NOT EXISTS apple_health_workout_rpe (
      account TEXT NOT NULL,
      workout_start_at INTEGER NOT NULL,
      rpe INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account, workout_start_at)
    );
  `);
}
