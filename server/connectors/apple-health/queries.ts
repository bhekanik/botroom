import { buildMorningBriefingPacket } from './briefing.ts';
import { computeFitnessPillars } from './session-suggestion.ts';
import {
  DEFAULT_SOURCE_ORDER_BY_METRIC,
  dedupeWorkoutsBySource,
  normalizeSource,
  resolveSourceOrder,
} from './sources.ts';
import type { AppleHealthStore } from './store.ts';
import { dayBoundsMs, localDateForMs, resolveTimeZone, shiftLocalDate } from './time.ts';
import { workoutActivityName } from './training-load.ts';
import type { DailyFeatureRow } from './types.ts';

export type AppleHealthQueryInput = {
  action: 'today' | 'sleep' | 'trends' | 'workouts' | 'pillars' | 'status';
  date?: string;
  days?: number;
};

export function runAppleHealthQuery(options: {
  store: AppleHealthStore;
  account: string;
  input: AppleHealthQueryInput;
  nowMs: number;
  timezone: string;
  viewSync: Record<string, unknown>;
  sourcePriorityByMetric: Record<string, string[]>;
  recomputeDateRange: (account: string, startDate: string, endDate: string) => number;
  ensureDailyFeature: (account: string, localDate: string) => DailyFeatureRow;
}): Record<string, unknown> {
  const { store, account, input, nowMs } = options;
  const tz = resolveTimeZone(options.timezone);
  const todayDate = input.date ?? localDateForMs(nowMs, tz);
  const conn = store.getConnection(account);
  const stats = store.sampleStats(account);

  if (input.action === 'status') {
    return {
      connected: Boolean(conn && (conn.enabled || stats.totalSamples > 0)),
      ...options.viewSync,
      sourcePriorityByMetric: options.sourcePriorityByMetric,
      defaults: DEFAULT_SOURCE_ORDER_BY_METRIC,
    };
  }

  if (!conn && stats.totalSamples === 0) {
    return {
      connected: false,
      actionRequired: {
        tool: 'propose_setting',
        setting: 'apple_health',
        value: { enabled: true },
      },
      message:
        'Apple Health is not connected yet. Offer the person an inline Connect Apple Health card right in this chat by calling propose_setting (load it with tool_search if needed) with setting "apple_health" and value { enabled: true } instead of telling them to navigate Settings.',
    };
  }

  if (input.action === 'today') {
    options.recomputeDateRange(account, shiftLocalDate(todayDate, -1), todayDate);
    const today = options.ensureDailyFeature(account, todayDate);
    const yesterday = store.readDailyFeature(account, shiftLocalDate(todayDate, -1));
    return buildMorningBriefingPacket({
      today,
      yesterday,
      lastSyncAt: conn?.lastSyncAt ?? null,
      nowMs,
    });
  }

  const days = Math.max(1, Math.min(60, input.days ?? 7));
  const startDate = shiftLocalDate(todayDate, -(days - 1));
  options.recomputeDateRange(account, startDate, todayDate);
  const rows = store.readDailyFeaturesRange(account, startDate, todayDate);

  if (input.action === 'sleep') {
    return {
      range: { startDate, endDate: todayDate, days: rows.length },
      nights: rows.map((r) => ({
        date: r.localDate,
        nightStatus: r.nightStatus,
        totalHours: r.sleep ? Math.round((r.sleep.totalMinutes / 60) * 100) / 100 : null,
        score: r.sleepScore.score,
        efficiencyPct: r.sleep?.efficiencyPct ?? null,
        deepMin: r.sleep?.deepMinutes ?? null,
        remMin: r.sleep?.remMinutes ?? null,
        coreMin: r.sleep?.coreMinutes ?? null,
        awakeMin: r.sleep?.awakeMinutes ?? null,
        napMin: r.sleep?.napMinutes ?? null,
        source: r.sleep?.source ?? null,
      })),
    };
  }

  if (input.action === 'trends') {
    return {
      range: { startDate, endDate: todayDate, days: rows.length },
      days: rows.map((r) => ({
        date: r.localDate,
        sleepHours: r.sleep ? Math.round((r.sleep.totalMinutes / 60) * 100) / 100 : null,
        sleepScore: r.sleepScore.score,
        readinessScore: r.recovery.score,
        readinessVerdict: r.recovery.verdict,
        hrvMs: r.hrvAvg,
        hrvBand: r.hrvBand,
        rhrBpm: r.rhrAvg,
        tempDeltaC: r.tempDeltaC,
        bodyStrain: r.bodyStrain.level,
        steps: r.steps,
        activeEnergyKcal: r.activeEnergyKcal,
        loadAu: r.trainingLoad.dailyLoadAu,
        status: r.trainingLoad.status,
      })),
    };
  }

  if (input.action === 'workouts') {
    const boundsStart = dayBoundsMs(startDate, tz).startMs;
    const boundsEnd = dayBoundsMs(todayDate, tz).endMs;
    const raw = store
      .readSamplesInRange(account, boundsStart, boundsEnd)
      .filter((s) => s.sampleClass === 'workout' || s.type.startsWith('workout_'));
    const order = resolveSourceOrder(store.configOf(account).sourcePriorityByMetric, 'workouts');
    const deduped = dedupeWorkoutsBySource(raw, order);
    return {
      range: { startDate, endDate: todayDate },
      count: deduped.length,
      workouts: deduped.map((w) => ({
        date: localDateForMs(w.startAt, tz),
        startAt: new Date(w.startAt).toISOString(),
        activity: workoutActivityName(w.workout?.activityType ?? 3000, w.workout?.activityName),
        durationMinutes:
          Math.round(((w.workout?.durationSec ?? (w.endAt - w.startAt) / 1000) / 60) * 10) / 10,
        distanceKm:
          w.workout?.totalDistanceMeters != null
            ? Math.round((w.workout.totalDistanceMeters / 1000) * 100) / 100
            : null,
        energyKcal:
          w.workout?.totalEnergyKcal != null ? Math.round(w.workout.totalEnergyKcal) : null,
        avgHeartRate: w.workout?.avgHeartRate ?? null,
        source: normalizeSource(w).key,
      })),
    };
  }

  const p28Start = shiftLocalDate(todayDate, -27);
  options.recomputeDateRange(account, p28Start, todayDate);
  const rows28 = store.readDailyFeaturesRange(account, p28Start, todayDate);
  const cfg = store.configOf(account);
  const currentYear = Number(todayDate.slice(0, 4)) || 2026;
  const age = cfg.birthYear != null ? Math.max(15, currentYear - cfg.birthYear) : null;
  const pillars = computeFitnessPillars({
    days28d: rows28.map((r) => ({
      localDate: r.localDate,
      workoutTypes: r.workoutTypes,
      workoutMinutes: r.workoutMinutes,
      exerciseMinutes: r.exerciseMinutes,
      hasWearSignal: r.steps > 0 || r.sleep != null || r.workoutMinutes > 0 || r.rhrAvg != null,
    })),
    fitnessFocus: cfg.fitnessFocus,
    age,
  });
  return {
    range: { startDate: p28Start, endDate: todayDate },
    fitnessFocus: cfg.fitnessFocus,
    ...pillars,
  };
}
