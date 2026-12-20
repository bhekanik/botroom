import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { deriveDailyFeatures } from './derivation.ts';
import { normalizeChangePages, parseHealthAutoExportPayload } from './normalize-ingest.ts';
import { runAppleHealthQuery } from './queries.ts';
import type { AppleHealthQueryInput } from './queries.ts';
import { normalizeSource, resolveSourceOrder } from './sources.ts';
import { AppleHealthStore } from './store.ts';
import { dayBoundsMs, localDateForMs, resolveTimeZone, shiftLocalDate } from './time.ts';
import type {
  BiologicalSex,
  DailyFeatureRow,
  FitnessFocus,
  HealthCheckinInput,
  MetricGroup,
  SyncPageOutcome,
} from './types.ts';

const WEBHOOK_TOKEN_PREFIX = 'brh_';
const MAX_RECOMPUTE_BACKFILL_DAYS = 90;

export type { AppleHealthQueryInput } from './queries.ts';

export type AppleHealthSettingsView = {
  connected: boolean;
  enabled: boolean;
  fitnessFocus: FitnessFocus;
  birthYear: number | null;
  sex: BiologicalSex | null;
  sourcePriorityByMetric: Record<MetricGroup, string[]>;
  webhook: {
    configured: boolean;
    last4: string | null;
    endpointTemplate: string;
  };
  sync: {
    lastSyncAt: string | null;
    lastSyncSource: string | null;
    totalSamples: number;
    latestSleepAt: string | null;
    latestHrvAt: string | null;
    latestWorkoutAt: string | null;
    detectedSources: string[];
  };
};

export type AppleHealthOptions = {
  db: DatabaseSync;
  timezone: () => string;
  webhookOrigin?: () => string | null;
  now?: () => number;
};

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class AppleHealth {
  readonly store: AppleHealthStore;
  private readonly timezone: () => string;
  private readonly webhookOrigin: () => string | null;
  private readonly now: () => number;

  constructor(options: AppleHealthOptions) {
    this.store = new AppleHealthStore(options.db);
    this.timezone = options.timezone;
    this.webhookOrigin = options.webhookOrigin ?? (() => null);
    this.now = options.now ?? Date.now;
  }

  view(account: string): AppleHealthSettingsView {
    const conn = this.store.getConnection(account);
    const stats = this.store.sampleStats(account);
    const origin = this.webhookOrigin();
    const base = origin ? origin.replace(/\/+$/, '') : '';
    const endpointTemplate = `${base}/api/webhooks/apple-health/<token>`;
    const config = this.store.configOf(account);

    return {
      connected: Boolean(conn && (conn.enabled || conn.webhookTokenHash || stats.totalSamples > 0)),
      enabled: conn?.enabled ?? false,
      fitnessFocus: config.fitnessFocus,
      birthYear: config.birthYear,
      sex: config.sex,
      sourcePriorityByMetric: {
        sleep: resolveSourceOrder(config.sourcePriorityByMetric, 'sleep'),
        vitals: resolveSourceOrder(config.sourcePriorityByMetric, 'vitals'),
        steps: resolveSourceOrder(config.sourcePriorityByMetric, 'steps'),
        workouts: resolveSourceOrder(config.sourcePriorityByMetric, 'workouts'),
      },
      webhook: {
        configured: Boolean(conn?.webhookTokenHash),
        last4: conn?.webhookLast4 ?? null,
        endpointTemplate,
      },
      sync: {
        lastSyncAt: conn?.lastSyncAt != null ? new Date(conn.lastSyncAt).toISOString() : null,
        lastSyncSource: conn?.lastSyncSource ?? null,
        totalSamples: stats.totalSamples,
        latestSleepAt:
          stats.latestSleepAt != null ? new Date(stats.latestSleepAt).toISOString() : null,
        latestHrvAt: stats.latestHrvAt != null ? new Date(stats.latestHrvAt).toISOString() : null,
        latestWorkoutAt:
          stats.latestWorkoutAt != null ? new Date(stats.latestWorkoutAt).toISOString() : null,
        detectedSources: [
          ...new Set(stats.detectedSources.map((s) => normalizeSource({ sourceName: s }).key)),
        ],
      },
    };
  }

  configure(
    account: string,
    input: {
      enabled?: boolean;
      fitnessFocus?: FitnessFocus;
      birthYear?: number | null;
      sex?: BiologicalSex | null;
      sourcePriorityByMetric?: Partial<Record<MetricGroup, string[]>>;
    },
  ): AppleHealthSettingsView {
    const nowMs = this.now();
    this.store.upsertConnection(account, input, nowMs);
    this.recomputeRecent(account, 30);
    return this.view(account);
  }

  rotateWebhookToken(account: string): {
    token: string;
    endpointUrl: string;
    settings: AppleHealthSettingsView;
  } {
    const nowMs = this.now();
    const token = `${WEBHOOK_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
    const tokenHash = hashToken(token);
    const last4 = token.slice(-4);
    this.store.upsertConnection(
      account,
      { enabled: true, webhookTokenHash: tokenHash, webhookLast4: last4 },
      nowMs,
    );
    const origin = this.webhookOrigin();
    const base = origin ? origin.replace(/\/+$/, '') : '';
    return {
      token,
      endpointUrl: `${base}/api/webhooks/apple-health/${token}`,
      settings: this.view(account),
    };
  }

  revokeWebhookToken(account: string): AppleHealthSettingsView {
    this.store.upsertConnection(
      account,
      { webhookTokenHash: null, webhookLast4: null },
      this.now(),
    );
    return this.view(account);
  }

  disconnect(account: string, deleteData: boolean): AppleHealthSettingsView {
    if (deleteData) {
      this.store.clearAccountData(account, false);
    } else {
      this.store.upsertConnection(
        account,
        { enabled: false, webhookTokenHash: null, webhookLast4: null },
        this.now(),
      );
    }
    return this.view(account);
  }

  ingestChangePages(
    account: string,
    body: unknown,
  ): { outcomes: SyncPageOutcome[]; recomputedDates: number; lastSyncAt: string } {
    if (!this.store.getConnection(account)?.enabled) {
      throw new Error('Connect Apple Health before syncing samples.');
    }
    const pages = normalizeChangePages(body);
    if (!pages.length) throw new Error('Provide at least one valid Apple Health change page.');
    const nowMs = this.now();
    const outcomes: SyncPageOutcome[] = [];
    let earliestSampleMs = Number.POSITIVE_INFINITY;
    let totalMutated = 0;

    for (const page of pages) {
      const outcome = this.store.commitChangePage(account, page, nowMs);
      outcomes.push(outcome);
      if (outcome.status === 'committed') {
        totalMutated += outcome.inserted + outcome.updated + outcome.deleted;
        for (const s of page.samples) {
          if (s.startAt < earliestSampleMs) earliestSampleMs = s.startAt;
        }
      }
    }

    this.store.upsertConnection(
      account,
      { lastSyncAt: nowMs, lastSyncSource: 'ios_healthkit' },
      nowMs,
    );

    const recomputedDates =
      totalMutated > 0 ? this.recomputeFromTimestamp(account, earliestSampleMs) : 0;

    return { outcomes, recomputedDates, lastSyncAt: new Date(nowMs).toISOString() };
  }

  rebaseCheckpoint(
    account: string,
    input: { deviceId: string; sampleType: string; newAnchor: string | null },
  ): { ok: true; deviceId: string; sampleType: string; anchor: string | null } {
    this.store.rebaseCheckpoint(
      account,
      input.deviceId,
      input.sampleType,
      input.newAnchor,
      this.now(),
    );
    return {
      ok: true,
      deviceId: input.deviceId,
      sampleType: input.sampleType,
      anchor: input.newAnchor,
    };
  }

  ingestWebhook(
    token: string,
    rawBody: Buffer,
  ):
    | {
        accepted: true;
        inserted: number;
        updated: number;
        recomputedDates: number;
        lastSyncAt: string;
      }
    | { accepted: false; httpStatus: 400 | 401; reason: string } {
    if (!token || !token.startsWith(WEBHOOK_TOKEN_PREFIX)) {
      return { accepted: false, httpStatus: 401, reason: 'Invalid Apple Health token.' };
    }
    const account = this.store.findAccountByWebhookHash(hashToken(token));
    if (!account) {
      return { accepted: false, httpStatus: 401, reason: 'Unknown Apple Health token.' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { accepted: false, httpStatus: 400, reason: 'Request body must be valid JSON.' };
    }

    const samples = parseHealthAutoExportPayload(parsed);
    const nowMs = this.now();
    const counts = this.store.upsertWebhookSamples(account, samples, nowMs);
    this.store.upsertConnection(account, { lastSyncAt: nowMs, lastSyncSource: 'webhook' }, nowMs);

    let earliestMs = Number.POSITIVE_INFINITY;
    for (const s of samples) {
      if (s.startAt < earliestMs) earliestMs = s.startAt;
    }
    const recomputedDates =
      counts.inserted + counts.updated > 0 ? this.recomputeFromTimestamp(account, earliestMs) : 0;

    return {
      accepted: true,
      inserted: counts.inserted,
      updated: counts.updated,
      recomputedDates,
      lastSyncAt: new Date(nowMs).toISOString(),
    };
  }

  logCheckin(
    account: string,
    input: HealthCheckinInput,
  ): { localDate: string; readinessScore: number | null; verdict: string } {
    const nowMs = this.now();
    const tz = resolveTimeZone(this.timezone());
    const localDate = input.localDate ?? localDateForMs(nowMs, tz);
    this.store.saveCheckin(account, localDate, input, nowMs);
    this.recomputeDateRange(account, localDate, localDateForMs(nowMs, tz));
    const row = this.ensureDailyFeature(account, localDate);
    return { localDate, readinessScore: row.recovery.score, verdict: row.recovery.verdict };
  }

  recomputeFromTimestamp(account: string, earliestSampleMs: number): number {
    const nowMs = this.now();
    const tz = resolveTimeZone(this.timezone());
    const today = localDateForMs(nowMs, tz);
    const minDate = shiftLocalDate(today, -MAX_RECOMPUTE_BACKFILL_DAYS);
    const fromDate = Number.isFinite(earliestSampleMs)
      ? localDateForMs(earliestSampleMs, tz)
      : shiftLocalDate(today, -1);
    const clampedStart = fromDate < minDate ? minDate : fromDate > today ? today : fromDate;
    return this.recomputeDateRange(account, clampedStart, today);
  }

  recomputeRecent(account: string, days: number): number {
    const nowMs = this.now();
    const tz = resolveTimeZone(this.timezone());
    const today = localDateForMs(nowMs, tz);
    const startDate = shiftLocalDate(today, -Math.max(1, Math.min(90, days)));
    return this.recomputeDateRange(account, startDate, today);
  }

  recomputeDateRange(account: string, startDate: string, endDate: string): number {
    const nowMs = this.now();
    const tz = resolveTimeZone(this.timezone());
    const conn = this.store.getConnection(account);
    const config = this.store.configOf(account);
    const historyStart = shiftLocalDate(startDate, -65);
    const rangeStartMs = dayBoundsMs(historyStart, tz).startMs - 8 * 3_600_000;
    const rangeEndMs = dayBoundsMs(endDate, tz).endMs + 8 * 3_600_000;

    const samples = this.store.readSamplesInRange(account, rangeStartMs, rangeEndMs);
    const checkins = this.store.readCheckinsMap(account, historyStart, endDate);
    const rpes = this.store.readWorkoutRpeMap(account, rangeStartMs, rangeEndMs);

    const derived = deriveDailyFeatures({
      startDate,
      endDate,
      timezone: tz,
      nowMs,
      lastSyncAt: conn?.lastSyncAt ?? null,
      config,
      samples,
      checkinsByDate: checkins,
      rpeByWorkoutStartAt: rpes,
    });
    this.store.saveDailyFeatures(account, derived);
    return derived.length;
  }

  private ensureDailyFeature(account: string, localDate: string): DailyFeatureRow {
    const existing = this.store.readDailyFeature(account, localDate);
    if (existing) return existing;
    this.recomputeDateRange(account, localDate, localDate);
    return this.store.readDailyFeature(account, localDate)!;
  }

  query(account: string, input: AppleHealthQueryInput): Record<string, unknown> {
    const v = this.view(account);
    return runAppleHealthQuery({
      store: this.store,
      account,
      input,
      nowMs: this.now(),
      timezone: this.timezone(),
      viewSync: v.sync,
      sourcePriorityByMetric: v.sourcePriorityByMetric,
      recomputeDateRange: (acc, s, e) => this.recomputeDateRange(acc, s, e),
      ensureDailyFeature: (acc, d) => this.ensureDailyFeature(acc, d),
    });
  }
}
