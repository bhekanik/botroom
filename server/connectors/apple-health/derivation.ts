import { extractRawDays } from './raw-day.ts';
import type { CheckinRecord } from './raw-day.ts';
import { computeRecovery } from './readiness.ts';
import {
  computeFitnessPillars,
  detectReadinessPlateau,
  detectUnderStimulation,
  suggestSession,
} from './session-suggestion.ts';
import { computeNightStatus, computeSleepScore, detectSleepEnd } from './sleep.ts';
import { listLocalDates, localDateForMs, resolveTimeZone, shiftLocalDate } from './time.ts';
import { computeTrainingState } from './training-load.ts';
import type { DailyLoadPoint } from './training-load.ts';
import type { AppleHealthConfig, CanonicalHealthSample, DailyFeatureRow } from './types.ts';
import {
  evaluateBodyStrain,
  evaluateHrvSwc,
  filterByDominantSource,
  mean,
  sampleStdDev,
} from './vitals.ts';

export type { CheckinRecord } from './raw-day.ts';

export function deriveDailyFeatures(options: {
  startDate: string;
  endDate: string;
  timezone: string;
  nowMs: number;
  lastSyncAt: number | null;
  config: AppleHealthConfig;
  samples: readonly CanonicalHealthSample[];
  checkinsByDate: ReadonlyMap<string, CheckinRecord>;
  rpeByWorkoutStartAt: ReadonlyMap<number, number>;
}): DailyFeatureRow[] {
  const tz = resolveTimeZone(options.timezone);
  const todayLocalDate = localDateForMs(options.nowMs, tz);
  const historyStart = shiftLocalDate(options.startDate, -63);
  const allDates = listLocalDates(historyStart, options.endDate);
  if (!allDates.length) return [];

  const currentYear = Number(todayLocalDate.slice(0, 4)) || 2026;
  const age =
    options.config.birthYear != null ? Math.max(15, currentYear - options.config.birthYear) : null;

  const rawDays = extractRawDays({
    allDates,
    timezone: tz,
    currentYear,
    config: options.config,
    samples: options.samples,
    checkinsByDate: options.checkinsByDate,
    rpeByWorkoutStartAt: options.rpeByWorkoutStartAt,
  });

  const flaggedNights = new Set<string>();
  const computedRows: DailyFeatureRow[] = [];

  for (let i = 0; i < rawDays.length; i += 1) {
    const day = rawDays[i]!;
    const prior7Sleep = rawDays
      .slice(Math.max(0, i - 7), i)
      .map((d) => d.sleep?.totalMinutes ?? 0)
      .filter((m) => m > 0);
    const sleepScore = computeSleepScore(day.sleep, prior7Sleep);

    const prior28 = rawDays
      .slice(Math.max(0, i - 28), i)
      .filter((d) => !flaggedNights.has(d.localDate));
    const prior60 = rawDays
      .slice(Math.max(0, i - 60), i)
      .filter((d) => !flaggedNights.has(d.localDate));

    const rhrPool = filterByDominantSource(
      prior28
        .filter((d) => d.rhrAvg != null)
        .map((d) => ({ value: d.rhrAvg!, source: d.rhrSource })),
    ).filtered.map((e) => e.value);
    const respPool = filterByDominantSource(
      prior28
        .filter((d) => d.respiratoryRate != null)
        .map((d) => ({ value: d.respiratoryRate!, source: d.respSource })),
    ).filtered.map((e) => e.value);
    const tempPool = filterByDominantSource(
      prior28
        .filter((d) => d.sleepingTempAvg != null)
        .map((d) => ({ value: d.sleepingTempAvg!, source: d.tempSource })),
    ).filtered.map((e) => e.value);
    const spo2Pool = filterByDominantSource(
      prior28
        .filter((d) => d.oxygenSaturationPct != null)
        .map((d) => ({ value: d.oxygenSaturationPct!, source: d.spo2Source })),
    ).filtered.map((e) => e.value);

    const activeMetric = day.hrvMetric ?? 'sdnn';
    const hrvPrior60 = filterByDominantSource(
      prior60
        .filter((d) => d.hrvAvg != null && d.hrvMetric === activeMetric)
        .map((d) => ({ value: d.hrvAvg!, source: d.hrvSource })),
    ).filtered.map((e) => e.value);
    const hrvPrior28 = filterByDominantSource(
      prior28
        .filter((d) => d.hrvAvg != null && d.hrvMetric === activeMetric)
        .map((d) => ({ value: d.hrvAvg!, source: d.hrvSource })),
    ).filtered.map((e) => e.value);
    const hrvTrailing7 = rawDays
      .slice(Math.max(0, i - 6), i + 1)
      .filter((d) => d.hrvAvg != null && d.hrvMetric === activeMetric)
      .map((d) => d.hrvAvg!);

    const hrvSwc = evaluateHrvSwc({
      todayHrvMs: day.hrvAvg,
      trailing7dHrvMs: hrvTrailing7,
      baseline60dHrvMs: hrvPrior60,
    });

    const priorNightDate = i > 0 ? rawDays[i - 1]!.localDate : '';
    const bodyStrain = evaluateBodyStrain({
      today: {
        rhr: day.rhrAvg,
        respiratoryRate: day.respiratoryRate,
        wristTemp: day.sleepingTempAvg,
        hrv: day.hrvAvg,
        spo2: day.oxygenSaturationPct,
      },
      history28d: {
        rhr: rhrPool,
        respiratoryRate: respPool,
        wristTemp: tempPool,
        hrv: hrvPrior28,
        spo2: spo2Pool,
      },
      priorNightFlagged: flaggedNights.has(priorNightDate),
    });
    if (bodyStrain.level !== 'none') flaggedNights.add(day.localDate);

    const rhrMean28d = rhrPool.length >= 3 ? Math.round(mean(rhrPool) * 10) / 10 : null;
    const rhrSd28d = rhrPool.length >= 3 ? sampleStdDev(rhrPool) : null;
    const rhrDeltaBpm =
      day.rhrAvg != null && rhrMean28d != null
        ? Math.round((day.rhrAvg - rhrMean28d) * 10) / 10
        : null;

    const tempMean28d = tempPool.length >= 3 ? mean(tempPool) : null;
    const tempDeltaC =
      day.sleepingTempAvg != null && tempMean28d != null
        ? Math.round((day.sleepingTempAvg - tempMean28d) * 100) / 100
        : null;

    const loadSlice = rawDays.slice(Math.max(0, i - 62), i + 1);
    const loadSeries: DailyLoadPoint[] = loadSlice.map((d) => ({
      localDate: d.localDate,
      loadAu: d.dailyLoadAu,
      hasWearSignal: d.hasWearSignal,
      workoutMinutes: d.workoutMinutes,
      hardMinutes: d.zoneMinutes[3] + d.zoneMinutes[4],
    }));
    const vo2Points = loadSlice
      .map((d, idx) => (d.vo2Max != null ? { dayIndex: idx, value: d.vo2Max } : null))
      .filter((p): p is { dayIndex: number; value: number } => p !== null);

    const trainingLoad = computeTrainingState({
      series: loadSeries,
      todayLoadAu: day.dailyLoadAu,
      todayZones: day.zoneMinutes,
      vo2Points,
    });

    const prior63 = rawDays.slice(Math.max(0, i - 63), i);
    const onsetMinutes63d = prior63
      .map((d) => d.sleep?.onsetMinute)
      .filter((v): v is number => v != null);
    const wakeMinutes63d = prior63
      .map((d) => d.sleep?.wakeMinute)
      .filter((v): v is number => v != null);

    const recovery = computeRecovery({
      subjectiveStress: day.checkin?.stress ?? null,
      subjectiveSoreness: day.checkin?.soreness ?? null,
      hrvZScore: hrvSwc.zScore,
      hrvBand: hrvSwc.band,
      sleepScore: sleepScore.score,
      rhrValue: day.rhrAvg,
      rhrMean28d,
      rhrSd28d,
      rhrDeltaBpm,
      trainingLoad,
      onsetMinutes63d,
      wakeMinutes63d,
      tempDeltaC,
      bodyStrain,
    });

    const window28 = rawDays.slice(Math.max(0, i - 27), i + 1);
    const pillars = computeFitnessPillars({
      days28d: window28,
      fitnessFocus: options.config.fitnessFocus,
      age,
    });

    const recent7 = rawDays.slice(Math.max(0, i - 6), i + 1);
    const recent7dZones: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    for (const d of recent7) {
      for (let z = 0; z < 5; z += 1) recent7dZones[z]! += d.zoneMinutes[z]!;
    }

    const suggestedSession = suggestSession({
      recovery,
      bodyStrain,
      trainingLoad,
      pillars,
      fitnessFocus: options.config.fitnessFocus,
      recent7dZones,
    });

    const nightStatus = computeNightStatus({
      sleep: day.sleep,
      localDate: day.localDate,
      todayLocalDate,
      nowMs: options.nowMs,
      timeZone: tz,
      lastSyncAt: options.lastSyncAt,
      hasMorningWearSignals: day.hasMorningWearSignals,
    });
    const sleepEnded = detectSleepEnd(day.sleep, options.nowMs);

    const prior4Computed = computedRows.slice(-4);
    const last5dForPlateau = [
      ...prior4Computed.map((r) => ({
        recoveryScore: r.recovery.score,
        sleepScore: r.sleepScore.score,
        scheduleRegScore: r.recovery.components.scheduleReg?.score ?? null,
        loadAu: r.trainingLoad.dailyLoadAu,
      })),
      {
        recoveryScore: recovery.score,
        sleepScore: sleepScore.score,
        scheduleRegScore: recovery.components.scheduleReg?.score ?? null,
        loadAu: trainingLoad.dailyLoadAu,
      },
    ];
    const readinessPlateau = detectReadinessPlateau({
      last5d: last5dForPlateau,
      ctl: trainingLoad.ctl,
    });
    const underStimulation = detectUnderStimulation({
      recovery,
      bodyStrain,
      trainingLoad,
      recent7dZones,
      daysWithWear7d: recent7.filter((d) => d.hasWearSignal).length,
    });

    const vitalsSources: Record<string, string> = {};
    if (day.hrvSource) vitalsSources.hrv = day.hrvSource;
    if (day.rhrSource) vitalsSources.rhr = day.rhrSource;
    if (day.respSource) vitalsSources.respiratoryRate = day.respSource;
    if (day.spo2Source) vitalsSources.spo2 = day.spo2Source;
    if (day.tempSource) vitalsSources.wristTemp = day.tempSource;

    computedRows.push({
      localDate: day.localDate,
      timezone: tz,
      computedAt: options.nowMs,
      sleep: day.sleep,
      sleepScore,
      nightStatus,
      sleepEnded,
      hrvAvg: day.hrvAvg,
      hrvMetric: day.hrvMetric,
      hrvSampleCount: day.hrvSampleCount,
      hrv7dLnMean: hrvSwc.hrv7dLnMean,
      hrv60dLnMean: hrvSwc.hrv60dLnMean,
      hrv60dLnSd: hrvSwc.hrv60dLnSd,
      hrvSwcDelta: hrvSwc.swcDelta,
      hrvBand: hrvSwc.band,
      rhrAvg: day.rhrAvg,
      rhr28dMean: rhrMean28d,
      rhrDeltaBpm,
      respiratoryRate: day.respiratoryRate,
      oxygenSaturationPct: day.oxygenSaturationPct,
      sleepingTempAvg: day.sleepingTempAvg,
      tempDeltaC,
      vitalsSources,
      bodyStrain,
      steps: day.steps,
      activeEnergyKcal: day.activeEnergyKcal,
      basalEnergyKcal: day.basalEnergyKcal,
      distanceMeters: day.distanceMeters,
      exerciseMinutes: day.exerciseMinutes,
      workoutMinutes: day.workoutMinutes,
      workoutCount: day.workoutCount,
      workoutTypes: day.workoutTypes,
      bodyMassKg: day.bodyMassKg,
      trainingLoad,
      recovery,
      suggestedSession,
      readinessPlateau,
      underStimulation,
      checkin: day.checkin
        ? {
            stress: day.checkin.stress,
            soreness: day.checkin.soreness,
            energy: day.checkin.energy,
            mood: day.checkin.mood,
            notes: day.checkin.notes,
          }
        : null,
    });
  }

  return computedRows.filter(
    (row) => row.localDate >= options.startDate && row.localDate <= options.endDate,
  );
}
