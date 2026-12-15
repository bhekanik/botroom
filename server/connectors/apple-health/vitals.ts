import { selectWinningSource } from './sources.ts';
import type {
  BodyStrainLevel,
  BodyStrainSignal,
  BodyStrainSummary,
  CanonicalHealthSample,
  HrvBand,
  HrvMetricKind,
} from './types.ts';

export const HK_TYPES = {
  sleepAnalysis: 'HKCategoryTypeIdentifierSleepAnalysis',
  hrvRmssd: 'HKQuantityTypeIdentifierHeartRateVariabilityRMSSD',
  hrvSdnn: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
  restingHeartRate: 'HKQuantityTypeIdentifierRestingHeartRate',
  heartRate: 'HKQuantityTypeIdentifierHeartRate',
  respiratoryRate: 'HKQuantityTypeIdentifierRespiratoryRate',
  oxygenSaturation: 'HKQuantityTypeIdentifierOxygenSaturation',
  wristTemperature: 'HKQuantityTypeIdentifierAppleSleepingWristTemperature',
  stepCount: 'HKQuantityTypeIdentifierStepCount',
  activeEnergy: 'HKQuantityTypeIdentifierActiveEnergyBurned',
  basalEnergy: 'HKQuantityTypeIdentifierBasalEnergyBurned',
  distanceWalkingRunning: 'HKQuantityTypeIdentifierDistanceWalkingRunning',
  distanceCycling: 'HKQuantityTypeIdentifierDistanceCycling',
  distanceSwimming: 'HKQuantityTypeIdentifierDistanceSwimming',
  exerciseTime: 'HKQuantityTypeIdentifierAppleExerciseTime',
  vo2Max: 'HKQuantityTypeIdentifierVO2Max',
  bodyMass: 'HKQuantityTypeIdentifierBodyMass',
} as const;

const STRAIN_Z_THRESHOLD = 1.5;
const DOMINANT_SOURCE_MIN_DAYS = 7;

export function mean(values: readonly number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function sampleStdDev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const sumSq = values.reduce((acc, v) => acc + (v - m) ** 2, 0);
  return Math.sqrt(sumSq / (values.length - 1));
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function mad(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const med = median(values);
  return median(values.map((v) => Math.abs(v - med)));
}

export function robustZ(value: number, med: number, madVal: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(med) || !Number.isFinite(madVal) || madVal <= 0) {
    return null;
  }
  return (0.6745 * (value - med)) / madVal;
}

export function filterToSleepWindow(
  samples: readonly CanonicalHealthSample[],
  sleepWindow: { startMs: number; endMs: number } | null,
): CanonicalHealthSample[] {
  if (!sleepWindow) return [...samples];
  const padMs = 30 * 60_000;
  const start = sleepWindow.startMs - padMs;
  const end = sleepWindow.endMs + padMs;
  return samples.filter((s) => s.startAt >= start && s.startAt <= end);
}

export function extractOvernightHrv(options: {
  rmssdSamples: readonly CanonicalHealthSample[];
  sdnnSamples: readonly CanonicalHealthSample[];
  sleepSpan: { startMs: number; endMs: number } | null;
  order: readonly string[];
}): {
  avgMs: number | null;
  metric: HrvMetricKind | null;
  sampleCount: number;
  source: string | null;
} {
  const tryKind = (list: readonly CanonicalHealthSample[], metric: HrvMetricKind) => {
    const positive = list.filter((s) => Number.isFinite(s.value) && s.value > 0);
    if (!positive.length) return null;
    const windowed = options.sleepSpan
      ? filterToSleepWindow(positive, options.sleepSpan)
      : positive;
    const pool = windowed.length ? windowed : options.sleepSpan ? [] : positive;
    if (!pool.length) return null;
    const selected = selectWinningSource(pool, options.order);
    if (!selected.samples.length) return null;
    const vals = selected.samples.map((s) => s.value);
    return {
      avgMs: Math.round(mean(vals) * 10) / 10,
      metric,
      sampleCount: vals.length,
      source: selected.source,
    };
  };

  return (
    tryKind(options.rmssdSamples, 'rmssd') ??
    tryKind(options.sdnnSamples, 'sdnn') ?? {
      avgMs: null,
      metric: null,
      sampleCount: 0,
      source: null,
    }
  );
}

export function selectDailyVitalAverage(
  samples: readonly CanonicalHealthSample[],
  order: readonly string[],
  scalePercentTo100 = false,
): { value: number | null; source: string | null } {
  const valid = samples.filter((s) => Number.isFinite(s.value) && s.value > 0);
  if (!valid.length) return { value: null, source: null };
  const selected = selectWinningSource(valid, order);
  if (!selected.samples.length) return { value: null, source: null };
  let avg = mean(selected.samples.map((s) => s.value));
  if (scalePercentTo100 && avg <= 1) avg *= 100;
  return { value: Math.round(avg * 100) / 100, source: selected.source };
}

export function dominantSourceOf(entries: readonly { source: string | null }[]): string | null {
  const counts = new Map<string, number>();
  let attributed = 0;
  for (const e of entries) {
    if (!e.source) continue;
    attributed += 1;
    counts.set(e.source, (counts.get(e.source) ?? 0) + 1);
  }
  if (attributed < DOMINANT_SOURCE_MIN_DAYS) return null;
  let best: string | null = null;
  let bestCount = 0;
  for (const [src, count] of counts) {
    if (count > bestCount) {
      best = src;
      bestCount = count;
    }
  }
  return best;
}

export function filterByDominantSource<T extends { source: string | null }>(
  entries: readonly T[],
): { dominant: string | null; filtered: T[] } {
  const dominant = dominantSourceOf(entries);
  if (!dominant) return { dominant: null, filtered: [...entries] };
  return {
    dominant,
    filtered: entries.filter((e) => e.source === dominant || e.source == null),
  };
}

export function evaluateHrvSwc(options: {
  todayHrvMs: number | null;
  trailing7dHrvMs: readonly number[];
  baseline60dHrvMs: readonly number[];
}): {
  hrv7dLnMean: number | null;
  hrv60dLnMean: number | null;
  hrv60dLnSd: number | null;
  swcDelta: number | null;
  band: HrvBand;
  zScore: number | null;
} {
  const ln7 = options.trailing7dHrvMs.filter((v) => v > 0).map((v) => Math.log(v));
  const ln60 = options.baseline60dHrvMs.filter((v) => v > 0).map((v) => Math.log(v));
  const hrv7dLnMean = ln7.length >= 3 ? mean(ln7) : null;
  const hrv60dLnMean = ln60.length >= 7 ? mean(ln60) : null;
  const hrv60dLnSd = ln60.length >= 7 ? sampleStdDev(ln60) : null;

  if (hrv60dLnMean == null || hrv60dLnSd == null || hrv60dLnSd <= 0) {
    return {
      hrv7dLnMean,
      hrv60dLnMean,
      hrv60dLnSd,
      swcDelta: null,
      band: 'insufficient_data',
      zScore: null,
    };
  }

  const probe =
    hrv7dLnMean ??
    (options.todayHrvMs != null && options.todayHrvMs > 0 ? Math.log(options.todayHrvMs) : null);
  if (probe == null) {
    return {
      hrv7dLnMean,
      hrv60dLnMean,
      hrv60dLnSd,
      swcDelta: null,
      band: 'insufficient_data',
      zScore: null,
    };
  }

  const swc = 0.5 * hrv60dLnSd;
  const delta = probe - hrv60dLnMean;
  const zScore = delta / hrv60dLnSd;
  let band: HrvBand = 'normal';
  if (delta < -swc) band = 'suppressed';
  else if (delta > swc) band = 'above_baseline';

  return {
    hrv7dLnMean: hrv7dLnMean != null ? Math.round(hrv7dLnMean * 1000) / 1000 : null,
    hrv60dLnMean: Math.round(hrv60dLnMean * 1000) / 1000,
    hrv60dLnSd: Math.round(hrv60dLnSd * 1000) / 1000,
    swcDelta: Math.round((delta / swc) * 100) / 100,
    band,
    zScore: Math.round(zScore * 100) / 100,
  };
}

export function evaluateBodyStrain(options: {
  today: {
    rhr: number | null;
    respiratoryRate: number | null;
    wristTemp: number | null;
    hrv: number | null;
    spo2: number | null;
  };
  history28d: {
    rhr: readonly number[];
    respiratoryRate: readonly number[];
    wristTemp: readonly number[];
    hrv: readonly number[];
    spo2: readonly number[];
  };
  priorNightFlagged: boolean;
}): BodyStrainSummary {
  const specs: Array<{
    metric: BodyStrainSignal['metric'];
    value: number | null;
    history: readonly number[];
    sign: 1 | -1;
  }> = [
    { metric: 'rhr', value: options.today.rhr, history: options.history28d.rhr, sign: 1 },
    {
      metric: 'respiratoryRate',
      value: options.today.respiratoryRate,
      history: options.history28d.respiratoryRate,
      sign: 1,
    },
    {
      metric: 'wristTemp',
      value: options.today.wristTemp,
      history: options.history28d.wristTemp,
      sign: 1,
    },
    { metric: 'hrv', value: options.today.hrv, history: options.history28d.hrv, sign: -1 },
    { metric: 'spo2', value: options.today.spo2, history: options.history28d.spo2, sign: -1 },
  ];

  const signals: BodyStrainSignal[] = [];
  for (const spec of specs) {
    if (spec.value == null || spec.history.length < 7) continue;
    const med = median(spec.history);
    const madVal = mad(spec.history);
    const z = robustZ(spec.value, med, madVal);
    if (z == null) continue;
    const oriented = z * spec.sign;
    if (oriented >= STRAIN_Z_THRESHOLD) {
      signals.push({
        metric: spec.metric,
        value: Math.round(spec.value * 100) / 100,
        median: Math.round(med * 100) / 100,
        mad: Math.round(madVal * 100) / 100,
        robustZ: Math.round(oriented * 100) / 100,
      });
    }
  }

  let level: BodyStrainLevel = 'none';
  if (signals.length >= 3) level = 'major';
  else if (signals.length === 2) level = options.priorNightFlagged ? 'major' : 'minor';

  return {
    level,
    signals,
    consecutiveFlaggedNights: level === 'none' ? 0 : options.priorNightFlagged ? 2 : 1,
  };
}
