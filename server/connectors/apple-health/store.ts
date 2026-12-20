import type { DatabaseSync } from 'node:sqlite';
import type { CheckinRecord } from './raw-day.ts';
import { initAppleHealthSchema } from './schema.ts';
import { commitChangePageTx, upsertSamplesInternal } from './store-sync.ts';
import type {
  AppleHealthConfig,
  BiologicalSex,
  CanonicalHealthSample,
  DailyFeatureRow,
  FitnessFocus,
  HealthCheckinInput,
  MetricGroup,
  SyncChangePageInput,
  SyncPageOutcome,
} from './types.ts';

export type ConnectionRow = {
  account: string;
  enabled: boolean;
  fitnessFocus: FitnessFocus;
  birthYear: number | null;
  sex: BiologicalSex | null;
  sourcePriorityByMetric: Partial<Record<MetricGroup, string[]>>;
  webhookTokenHash: string | null;
  webhookLast4: string | null;
  lastSyncAt: number | null;
  lastSyncSource: string | null;
  updatedAt: number;
};

const DEFAULT_CONFIG: AppleHealthConfig = {
  enabled: false,
  fitnessFocus: 'general',
  birthYear: null,
  sex: null,
  sourcePriorityByMetric: {},
};

export class AppleHealthStore {
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    initAppleHealthSchema(this.db);
  }

  getConnection(account: string): ConnectionRow | null {
    const row = this.db
      .prepare(
        `SELECT account, enabled, fitness_focus, birth_year, sex, source_priority_json,
                webhook_token_hash, webhook_last4, last_sync_at, last_sync_source, updated_at
         FROM apple_health_connections WHERE account = ?`,
      )
      .get(account) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapConnection(row);
  }

  findAccountByWebhookHash(hash: string): string | null {
    const row = this.db
      .prepare(
        'SELECT account FROM apple_health_connections WHERE webhook_token_hash = ? AND enabled = 1',
      )
      .get(hash) as { account?: string } | undefined;
    return row?.account ?? null;
  }

  private mapConnection(row: Record<string, unknown>): ConnectionRow {
    let sourcePriorityByMetric: Partial<Record<MetricGroup, string[]>> = {};
    try {
      const parsed = JSON.parse(String(row.source_priority_json ?? '{}'));
      if (parsed && typeof parsed === 'object') sourcePriorityByMetric = parsed;
    } catch {
      sourcePriorityByMetric = {};
    }
    return {
      account: String(row.account),
      enabled: Number(row.enabled) === 1,
      fitnessFocus: (row.fitness_focus as FitnessFocus) ?? 'general',
      birthYear: typeof row.birth_year === 'number' ? row.birth_year : null,
      sex: (row.sex as BiologicalSex | null) ?? null,
      sourcePriorityByMetric,
      webhookTokenHash: typeof row.webhook_token_hash === 'string' ? row.webhook_token_hash : null,
      webhookLast4: typeof row.webhook_last4 === 'string' ? row.webhook_last4 : null,
      lastSyncAt: typeof row.last_sync_at === 'number' ? row.last_sync_at : null,
      lastSyncSource: typeof row.last_sync_source === 'string' ? row.last_sync_source : null,
      updatedAt: Number(row.updated_at ?? 0),
    };
  }

  configOf(account: string): AppleHealthConfig {
    const conn = this.getConnection(account);
    if (!conn) return { ...DEFAULT_CONFIG };
    return {
      enabled: conn.enabled,
      fitnessFocus: conn.fitnessFocus,
      birthYear: conn.birthYear,
      sex: conn.sex,
      sourcePriorityByMetric: conn.sourcePriorityByMetric,
    };
  }

  upsertConnection(
    account: string,
    patch: Partial<{
      enabled: boolean;
      fitnessFocus: FitnessFocus;
      birthYear: number | null;
      sex: BiologicalSex | null;
      sourcePriorityByMetric: Partial<Record<MetricGroup, string[]>>;
      webhookTokenHash: string | null;
      webhookLast4: string | null;
      lastSyncAt: number | null;
      lastSyncSource: string | null;
    }>,
    nowMs: number,
  ): ConnectionRow {
    const existing = this.getConnection(account);
    const next: ConnectionRow = {
      account,
      enabled: patch.enabled ?? existing?.enabled ?? false,
      fitnessFocus: patch.fitnessFocus ?? existing?.fitnessFocus ?? 'general',
      birthYear: patch.birthYear !== undefined ? patch.birthYear : (existing?.birthYear ?? null),
      sex: patch.sex !== undefined ? patch.sex : (existing?.sex ?? null),
      sourcePriorityByMetric:
        patch.sourcePriorityByMetric ?? existing?.sourcePriorityByMetric ?? {},
      webhookTokenHash:
        patch.webhookTokenHash !== undefined
          ? patch.webhookTokenHash
          : (existing?.webhookTokenHash ?? null),
      webhookLast4:
        patch.webhookLast4 !== undefined ? patch.webhookLast4 : (existing?.webhookLast4 ?? null),
      lastSyncAt:
        patch.lastSyncAt !== undefined ? patch.lastSyncAt : (existing?.lastSyncAt ?? null),
      lastSyncSource:
        patch.lastSyncSource !== undefined
          ? patch.lastSyncSource
          : (existing?.lastSyncSource ?? null),
      updatedAt: nowMs,
    };

    this.db
      .prepare(
        `INSERT INTO apple_health_connections (
          account, enabled, fitness_focus, birth_year, sex, source_priority_json,
          webhook_token_hash, webhook_last4, last_sync_at, last_sync_source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account) DO UPDATE SET
          enabled = excluded.enabled,
          fitness_focus = excluded.fitness_focus,
          birth_year = excluded.birth_year,
          sex = excluded.sex,
          source_priority_json = excluded.source_priority_json,
          webhook_token_hash = excluded.webhook_token_hash,
          webhook_last4 = excluded.webhook_last4,
          last_sync_at = excluded.last_sync_at,
          last_sync_source = excluded.last_sync_source,
          updated_at = excluded.updated_at`,
      )
      .run(
        next.account,
        next.enabled ? 1 : 0,
        next.fitnessFocus,
        next.birthYear,
        next.sex,
        JSON.stringify(next.sourcePriorityByMetric),
        next.webhookTokenHash,
        next.webhookLast4,
        next.lastSyncAt,
        next.lastSyncSource,
        next.updatedAt,
      );
    return next;
  }

  commitChangePage(account: string, page: SyncChangePageInput, nowMs: number): SyncPageOutcome {
    return commitChangePageTx(this.db, account, page, nowMs);
  }

  rebaseCheckpoint(
    account: string,
    deviceId: string,
    sampleType: string,
    newAnchor: string | null,
    nowMs: number,
  ): void {
    this.db
      .prepare(
        `INSERT INTO apple_health_sync_checkpoints (account, device_id, sample_type, anchor, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account, device_id, sample_type) DO UPDATE SET
           anchor = excluded.anchor,
           updated_at = excluded.updated_at`,
      )
      .run(account, deviceId, sampleType, newAnchor, nowMs);
  }

  upsertWebhookSamples(
    account: string,
    samples: readonly CanonicalHealthSample[],
    nowMs: number,
  ): { inserted: number; updated: number } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const counts = upsertSamplesInternal(this.db, account, samples, nowMs);
      this.db.exec('COMMIT');
      return counts;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  readSamplesInRange(account: string, startMs: number, endMs: number): CanonicalHealthSample[] {
    const rows = this.db
      .prepare(
        `SELECT sample_uuid, type, sample_class, start_at, end_at, value, unit,
                category_value, workout_json, source_bundle, source_name, device_name, tz_offset_min
         FROM apple_health_samples
         WHERE account = ? AND end_at >= ? AND start_at <= ?
         ORDER BY start_at ASC`,
      )
      .all(account, startMs, endMs) as Record<string, unknown>[];

    return rows.map((r) => ({
      sampleUuid: String(r.sample_uuid),
      type: String(r.type),
      sampleClass: (r.sample_class as CanonicalHealthSample['sampleClass']) ?? 'quantity',
      startAt: Number(r.start_at),
      endAt: Number(r.end_at),
      value: Number(r.value),
      unit: String(r.unit ?? ''),
      categoryValue: typeof r.category_value === 'number' ? r.category_value : null,
      workout: typeof r.workout_json === 'string' ? JSON.parse(r.workout_json) : null,
      sourceBundleId: typeof r.source_bundle === 'string' ? r.source_bundle : null,
      sourceName: typeof r.source_name === 'string' ? r.source_name : null,
      deviceName: typeof r.device_name === 'string' ? r.device_name : null,
      tzOffsetMinutes: typeof r.tz_offset_min === 'number' ? r.tz_offset_min : null,
    }));
  }

  saveDailyFeatures(account: string, rows: readonly DailyFeatureRow[]): void {
    if (!rows.length) return;
    const stmt = this.db.prepare(
      `INSERT INTO apple_health_daily_features (account, local_date, timezone, payload_json, computed_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account, local_date) DO UPDATE SET
         timezone = excluded.timezone,
         payload_json = excluded.payload_json,
         computed_at = excluded.computed_at`,
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        stmt.run(account, row.localDate, row.timezone, JSON.stringify(row), row.computedAt);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  readDailyFeature(account: string, localDate: string): DailyFeatureRow | null {
    const row = this.db
      .prepare(
        'SELECT payload_json FROM apple_health_daily_features WHERE account = ? AND local_date = ?',
      )
      .get(account, localDate) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return null;
    return JSON.parse(row.payload_json) as DailyFeatureRow;
  }

  readDailyFeaturesRange(account: string, startDate: string, endDate: string): DailyFeatureRow[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM apple_health_daily_features
         WHERE account = ? AND local_date >= ? AND local_date <= ?
         ORDER BY local_date ASC`,
      )
      .all(account, startDate, endDate) as { payload_json: string }[];
    return rows.map((r) => JSON.parse(r.payload_json) as DailyFeatureRow);
  }

  saveCheckin(account: string, localDate: string, input: HealthCheckinInput, nowMs: number): void {
    const existing = this.db
      .prepare(
        'SELECT stress, soreness, energy, mood, notes FROM apple_health_checkins WHERE account = ? AND local_date = ?',
      )
      .get(account, localDate) as Record<string, unknown> | undefined;

    const stress = input.stress ?? (typeof existing?.stress === 'number' ? existing.stress : null);
    const soreness =
      input.soreness ?? (typeof existing?.soreness === 'number' ? existing.soreness : null);
    const energy = input.energy ?? (typeof existing?.energy === 'number' ? existing.energy : null);
    const mood = input.mood ?? (typeof existing?.mood === 'number' ? existing.mood : null);
    const notes = input.notes ?? (typeof existing?.notes === 'string' ? existing.notes : null);

    this.db
      .prepare(
        `INSERT INTO apple_health_checkins (account, local_date, stress, soreness, energy, mood, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account, local_date) DO UPDATE SET
           stress = excluded.stress,
           soreness = excluded.soreness,
           energy = excluded.energy,
           mood = excluded.mood,
           notes = excluded.notes,
           updated_at = excluded.updated_at`,
      )
      .run(account, localDate, stress, soreness, energy, mood, notes, nowMs);

    if (input.workoutStartAt != null && input.workoutRpe != null) {
      this.db
        .prepare(
          `INSERT INTO apple_health_workout_rpe (account, workout_start_at, rpe, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(account, workout_start_at) DO UPDATE SET
             rpe = excluded.rpe,
             updated_at = excluded.updated_at`,
        )
        .run(account, input.workoutStartAt, input.workoutRpe, nowMs);
    }
  }

  readCheckinsMap(account: string, startDate: string, endDate: string): Map<string, CheckinRecord> {
    const rows = this.db
      .prepare(
        `SELECT local_date, stress, soreness, energy, mood, notes
         FROM apple_health_checkins
         WHERE account = ? AND local_date >= ? AND local_date <= ?`,
      )
      .all(account, startDate, endDate) as Record<string, unknown>[];
    const map = new Map<string, CheckinRecord>();
    for (const r of rows) {
      const localDate = String(r.local_date);
      map.set(localDate, {
        localDate,
        stress: typeof r.stress === 'number' ? r.stress : null,
        soreness: typeof r.soreness === 'number' ? r.soreness : null,
        energy: typeof r.energy === 'number' ? r.energy : null,
        mood: typeof r.mood === 'number' ? r.mood : null,
        notes: typeof r.notes === 'string' ? r.notes : null,
      });
    }
    return map;
  }

  readWorkoutRpeMap(account: string, startMs: number, endMs: number): Map<number, number> {
    const rows = this.db
      .prepare(
        `SELECT workout_start_at, rpe FROM apple_health_workout_rpe
         WHERE account = ? AND workout_start_at >= ? AND workout_start_at <= ?`,
      )
      .all(account, startMs, endMs) as { workout_start_at: number; rpe: number }[];
    const map = new Map<number, number>();
    for (const r of rows) map.set(r.workout_start_at, r.rpe);
    return map;
  }

  sampleStats(account: string): {
    totalSamples: number;
    latestSleepAt: number | null;
    latestHrvAt: number | null;
    latestWorkoutAt: number | null;
    detectedSources: string[];
  } {
    const total = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM apple_health_samples WHERE account = ?')
      .get(account) as { cnt: number };
    const latestOf = (sql: string) => {
      const row = this.db.prepare(sql).get(account) as { ts?: number | null } | undefined;
      return typeof row?.ts === 'number' ? row.ts : null;
    };
    const sources = this.db
      .prepare(
        `SELECT DISTINCT COALESCE(source_name, source_bundle, '') AS src
         FROM apple_health_samples WHERE account = ? AND COALESCE(source_name, source_bundle, '') != ''
         LIMIT 20`,
      )
      .all(account) as { src: string }[];

    return {
      totalSamples: Number(total?.cnt ?? 0),
      latestSleepAt: latestOf(
        "SELECT MAX(end_at) AS ts FROM apple_health_samples WHERE account = ? AND type = 'HKCategoryTypeIdentifierSleepAnalysis'",
      ),
      latestHrvAt: latestOf(
        "SELECT MAX(start_at) AS ts FROM apple_health_samples WHERE account = ? AND type IN ('HKQuantityTypeIdentifierHeartRateVariabilityRMSSD', 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN')",
      ),
      latestWorkoutAt: latestOf(
        "SELECT MAX(end_at) AS ts FROM apple_health_samples WHERE account = ? AND sample_class = 'workout'",
      ),
      detectedSources: sources.map((s) => s.src),
    };
  }

  clearAccountData(account: string, keepConnection: boolean): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of [
        'apple_health_samples',
        'apple_health_deletions',
        'apple_health_sync_checkpoints',
        'apple_health_sync_receipts',
        'apple_health_daily_features',
        'apple_health_checkins',
        'apple_health_workout_rpe',
      ]) {
        this.db.prepare(`DELETE FROM ${table} WHERE account = ?`).run(account);
      }
      if (!keepConnection) {
        this.db.prepare('DELETE FROM apple_health_connections WHERE account = ?').run(account);
      } else {
        this.db
          .prepare(
            'UPDATE apple_health_connections SET last_sync_at = NULL, last_sync_source = NULL WHERE account = ?',
          )
          .run(account);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
