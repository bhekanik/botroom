import { DETECTED_WORKOUT_SOURCE, dedupeWorkoutsBySource, selectWinningSource } from './sources.ts';
import type {
  BiologicalSex,
  CanonicalHealthSample,
  TrainingLoadSummary,
  TrainingStatusLabel,
} from './types.ts';

const MAX_WORKOUT_MINUTES = 240;
const TRIMP_AU_PER_ZONE_MINUTE = 2;
const ZONE_WEIGHTS: readonly [number, number, number, number, number] = [0.3, 2, 3, 4, 5];
const CTL_TAU = 42;
const ATL_TAU = 7;
const LOAD_SEED_DAYS = 7;
const MIN_LOAD_HISTORY_DAYS = 14;
const MIN_COVERED_CHRONIC_DAYS = 28;
const MEANINGFUL_DAILY_LOAD = 20;
const LAYOFF_MIN_DAYS = 10;

const ACTIVITY_NAMES: Readonly<Record<number, string>> = {
  13: 'Cycling',
  16: 'Elliptical',
  20: 'Functional Strength',
  24: 'Hiking',
  35: 'Rowing',
  37: 'Running',
  44: 'Stair Climbing',
  46: 'Swimming',
  50: 'Traditional Strength',
  52: 'Walking',
  57: 'Yoga',
  58: 'Barre',
  59: 'Core Training',
  63: 'High Intensity Interval Training',
  66: 'Pilates',
  72: 'Tai Chi',
  75: 'Cooldown',
  77: 'Pickleball',
  3000: 'Other',
};

const ACTIVITY_PRIOR_RPE: Readonly<Record<number, number>> = {
  52: 2,
  57: 2,
  72: 2,
  75: 1,
  24: 3,
  58: 3,
  66: 3,
  16: 4,
  59: 4,
  20: 5,
  50: 6,
  37: 6,
  13: 5,
  35: 6,
  46: 5,
  63: 7,
};

export function workoutActivityName(activityType: number, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  return ACTIVITY_NAMES[activityType] ?? `Workout (${activityType})`;
}

export function estimateHrMax(
  birthYear: number | null,
  sex: BiologicalSex | null,
  currentYear: number,
): number {
  if (!birthYear || birthYear < 1920 || birthYear > currentYear - 10) return 190;
  const age = Math.max(15, Math.min(100, currentYear - birthYear));
  if (sex === 'female') return Math.round(206 - 0.88 * age);
  return Math.round(208 - 0.7 * age);
}

export function detectAmbientWorkouts(options: {
  exerciseSamples: readonly CanonicalHealthSample[];
  distanceSamples: readonly CanonicalHealthSample[];
  existingWorkouts: readonly CanonicalHealthSample[];
}): CanonicalHealthSample[] {
  const sorted = [...options.exerciseSamples]
    .filter((s) => s.endAt > s.startAt)
    .sort((a, b) => a.startAt - b.startAt);
  if (!sorted.length) return [];

  const bouts: Array<{ startAt: number; endAt: number }> = [];
  for (const s of sorted) {
    const last = bouts[bouts.length - 1];
    if (last && s.startAt - last.endAt <= 10 * 60_000) {
      if (s.endAt > last.endAt) last.endAt = s.endAt;
    } else {
      bouts.push({ startAt: s.startAt, endAt: s.endAt });
    }
  }

  const promoted: CanonicalHealthSample[] = [];
  for (const bout of bouts) {
    const durationMin = (bout.endAt - bout.startAt) / 60_000;
    if (durationMin < 20) continue;
    const overlapsExisting = options.existingWorkouts.some(
      (w) => bout.startAt < w.endAt && bout.endAt > w.startAt,
    );
    if (overlapsExisting) continue;
    let distMeters = 0;
    for (const d of options.distanceSamples) {
      if (d.startAt < bout.endAt && d.endAt > bout.startAt && d.value > 0) {
        distMeters += d.value;
      }
    }
    if (distMeters < 2000) continue;
    const speedMps = distMeters / ((bout.endAt - bout.startAt) / 1000);
    const activityType = speedMps >= 2.5 ? 37 : 52;
    promoted.push({
      sampleUuid: `detected_${bout.startAt}_${bout.endAt}`,
      type: `workout_${activityType}`,
      sampleClass: 'workout',
      startAt: bout.startAt,
      endAt: bout.endAt,
      value: durationMin,
      unit: 'min',
      sourceName: DETECTED_WORKOUT_SOURCE,
      workout: {
        activityType,
        activityName: workoutActivityName(activityType),
        durationSec: Math.round((bout.endAt - bout.startAt) / 1000),
        totalDistanceMeters: Math.round(distMeters),
      },
    });
  }
  return promoted;
}

export function computeDailyWorkoutsLoad(options: {
  workouts: readonly CanonicalHealthSample[];
  hrSamples: readonly CanonicalHealthSample[];
  rpeByStartAt: ReadonlyMap<number, number>;
  workoutSourceOrder: readonly string[];
  vitalsSourceOrder: readonly string[];
  hrMax: number;
  rhrFallback: number;
}): {
  dedupedWorkouts: CanonicalHealthSample[];
  dailyLoadAu: number;
  zoneMinutes: [number, number, number, number, number];
  workoutMinutes: number;
  workoutTypes: string[];
} {
  const dedupedWorkouts = dedupeWorkoutsBySource(options.workouts, options.workoutSourceOrder);
  const zones: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let dailyLoadAu = 0;
  let workoutMinutes = 0;
  const typesSet = new Set<string>();

  const rhr = Math.max(35, Math.min(100, options.rhrFallback));
  const hrr = Math.max(40, options.hrMax - rhr);

  for (const w of dedupedWorkouts) {
    const rawMin =
      w.workout?.durationSec != null && w.workout.durationSec > 0
        ? w.workout.durationSec / 60
        : (w.endAt - w.startAt) / 60_000;
    const durMin = Math.max(0, Math.min(MAX_WORKOUT_MINUTES, rawMin));
    if (durMin <= 0) continue;

    workoutMinutes += durMin;
    const activityType = w.workout?.activityType ?? 3000;
    typesSet.add(workoutActivityName(activityType, w.workout?.activityName));

    const windowHr = options.hrSamples.filter(
      (h) => h.startAt >= w.startAt && h.startAt <= w.endAt && h.value > 30 && h.value < 240,
    );
    const chosenHr = selectWinningSource(windowHr, options.vitalsSourceOrder).samples;

    let sessionLoad = 0;
    if (chosenHr.length >= 6) {
      const counts = [0, 0, 0, 0, 0];
      let activeCount = 0;
      for (const sample of chosenHr) {
        const pct = (sample.value - rhr) / hrr;
        if (pct < 0.3) continue;
        activeCount += 1;
        if (pct < 0.6) counts[0]! += 1;
        else if (pct < 0.7) counts[1]! += 1;
        else if (pct < 0.8) counts[2]! += 1;
        else if (pct < 0.9) counts[3]! += 1;
        else counts[4]! += 1;
      }
      if (activeCount > 0) {
        const activeDur = durMin * (activeCount / chosenHr.length);
        let trimp = 0;
        for (let z = 0; z < 5; z += 1) {
          const zMin = (counts[z]! / activeCount) * activeDur;
          zones[z]! += zMin;
          trimp += zMin * ZONE_WEIGHTS[z]!;
        }
        sessionLoad = trimp * TRIMP_AU_PER_ZONE_MINUTE;
      }
    }

    if (sessionLoad <= 0) {
      const userRpe = options.rpeByStartAt.get(w.startAt);
      const rpe = userRpe ?? ACTIVITY_PRIOR_RPE[activityType] ?? 5;
      sessionLoad = durMin * rpe;
    }

    dailyLoadAu += sessionLoad;
  }

  return {
    dedupedWorkouts,
    dailyLoadAu: Math.round(dailyLoadAu * 10) / 10,
    zoneMinutes: [
      Math.round(zones[0] * 10) / 10,
      Math.round(zones[1] * 10) / 10,
      Math.round(zones[2] * 10) / 10,
      Math.round(zones[3] * 10) / 10,
      Math.round(zones[4] * 10) / 10,
    ],
    workoutMinutes: Math.round(workoutMinutes * 10) / 10,
    workoutTypes: [...typesSet],
  };
}

export type DailyLoadPoint = {
  localDate: string;
  loadAu: number;
  hasWearSignal: boolean;
  workoutMinutes: number;
  hardMinutes: number;
};

function runEwma(loads: readonly number[]): {
  ctl: number;
  atl: number;
  ctl14dAgo: number;
} {
  const seedLen = Math.min(LOAD_SEED_DAYS, loads.length);
  const seed = loads.slice(0, seedLen).reduce((a, b) => a + b, 0) / Math.max(1, seedLen);
  const alphaCtl = 1 - Math.exp(-1 / CTL_TAU);
  const alphaAtl = 1 - Math.exp(-1 / ATL_TAU);
  let ctl = seed;
  let atl = seed;
  const ctlHistory: number[] = [];
  for (const l of loads) {
    ctl = ctl + alphaCtl * (l - ctl);
    atl = atl + alphaAtl * (l - atl);
    ctlHistory.push(ctl);
  }
  const idx14 = Math.max(0, ctlHistory.length - 15);
  return { ctl, atl, ctl14dAgo: ctlHistory[idx14] ?? ctl };
}

function classifyStatus(options: {
  ctl: number;
  atl: number;
  ctl14dAgo: number;
  trailingLayoffDays: number;
}): {
  status: TrainingStatusLabel;
  tsb: number;
  acwr: number;
  caution: boolean;
  cautionReasons: string[];
} {
  const tsb = options.ctl - options.atl;
  const acwr = options.ctl > 0.5 ? options.atl / options.ctl : 0;
  const ctlDelta = options.ctl - options.ctl14dAgo;
  const rising = options.ctl > 0 && ctlDelta > 0.03 * options.ctl;
  const falling = options.ctl > 0 && ctlDelta < -0.03 * options.ctl;
  const onLayoff = options.trailingLayoffDays >= LAYOFF_MIN_DAYS;
  const fatigued = acwr >= 1.5 && tsb < -0.3 * options.ctl && options.ctl >= 30;
  const cautionReasons: string[] = [];

  if (acwr >= 1.5 && options.ctl >= 30) cautionReasons.push('acute_load_spike');
  if (options.ctl >= 30 && tsb < -0.3 * options.ctl) cautionReasons.push('deep_negative_form');

  let status: TrainingStatusLabel = 'Maintaining';
  if ((fatigued && !rising) || (acwr >= 1.8 && options.ctl >= 30)) {
    status = 'Overreaching';
  } else if (fatigued && rising) {
    status = 'Productive';
  } else if (tsb > 0.1 * options.ctl && options.ctl > 0 && !onLayoff) {
    status = 'Peaking';
  } else if (falling || onLayoff) {
    status = 'Detraining';
  } else if (rising) {
    status = 'Productive';
  } else if (tsb < -0.15 * options.ctl) {
    status = 'Unproductive';
  }

  if (status === 'Overreaching' && !cautionReasons.includes('overreaching')) {
    cautionReasons.push('overreaching');
  }

  return {
    status,
    tsb,
    acwr,
    caution: cautionReasons.length > 0,
    cautionReasons,
  };
}

export function computeVo2Trend(points: readonly { dayIndex: number; value: number }[]): {
  latest: number | null;
  trend: 'rising' | 'flat' | 'falling' | null;
} {
  const valid = points.filter((p) => Number.isFinite(p.value) && p.value > 10 && p.value < 100);
  if (!valid.length) return { latest: null, trend: null };
  const latest = Math.round(valid[valid.length - 1]!.value * 10) / 10;
  if (valid.length < 3) return { latest, trend: null };

  const meanX = valid.reduce((a, p) => a + p.dayIndex, 0) / valid.length;
  const meanY = valid.reduce((a, p) => a + p.value, 0) / valid.length;
  let num = 0;
  let den = 0;
  for (const p of valid) {
    num += (p.dayIndex - meanX) * (p.value - meanY);
    den += (p.dayIndex - meanX) ** 2;
  }
  if (den <= 0) return { latest, trend: 'flat' };
  const slope30d = (num / den) * 30;
  if (slope30d >= 0.5) return { latest, trend: 'rising' };
  if (slope30d <= -0.5) return { latest, trend: 'falling' };
  return { latest, trend: 'flat' };
}

export function computeTrainingState(options: {
  series: readonly DailyLoadPoint[];
  todayLoadAu: number;
  todayZones: [number, number, number, number, number];
  vo2Points: readonly { dayIndex: number; value: number }[];
}): TrainingLoadSummary {
  const series = options.series;
  const vo2 = computeVo2Trend(options.vo2Points);

  const hasEverTrained = series.some((d) => d.loadAu >= MEANINGFUL_DAILY_LOAD);
  let trailingLayoffDays = 0;
  if (hasEverTrained) {
    for (let i = series.length - 1; i >= 0; i -= 1) {
      if (series[i]!.loadAu < MEANINGFUL_DAILY_LOAD) trailingLayoffDays += 1;
      else break;
    }
  }

  let daysSinceWorkout: number | null = null;
  let daysSinceHard: number | null = null;
  for (let i = series.length - 1; i >= 0; i -= 1) {
    const offset = series.length - 1 - i;
    if (daysSinceWorkout == null && series[i]!.workoutMinutes > 0) daysSinceWorkout = offset;
    if (daysSinceHard == null && series[i]!.hardMinutes >= 8) daysSinceHard = offset;
  }

  const last7 = series.slice(-7).map((d) => d.loadAu);
  let monotony: number | null = null;
  let strain: number | null = null;
  if (last7.length >= 5) {
    const m = last7.reduce((a, b) => a + b, 0) / last7.length;
    const sd = Math.sqrt(last7.reduce((acc, v) => acc + (v - m) ** 2, 0) / last7.length);
    if (sd > 0.01) {
      monotony = Math.round((m / sd) * 100) / 100;
      strain = Math.round(last7.reduce((a, b) => a + b, 0) * monotony);
    }
  }

  if (series.length < MIN_LOAD_HISTORY_DAYS) {
    return {
      dailyLoadAu: options.todayLoadAu,
      zoneMinutes: options.todayZones,
      ctl: null,
      atl: null,
      tsb: null,
      acwr: null,
      status: null,
      trailingLayoffDays,
      daysSinceWorkout,
      daysSinceHard,
      monotony,
      strain,
      uncertain: false,
      limited: true,
      caution: false,
      cautionReasons: [],
      vo2Max: vo2.latest,
      vo2Trend: vo2.trend,
    };
  }

  const last42 = series.slice(-42);
  const covered42 = last42.filter((d) => d.hasWearSignal).length;
  const limited = covered42 < MIN_COVERED_CHRONIC_DAYS;

  const zeroFilled = series.map((d) => d.loadAu);
  const maxObserved = Math.max(0, ...zeroFilled);
  const firstKnownIdx = series.findIndex((d) => d.hasWearSignal);
  const conservativeFilled = series.map((d, idx) => {
    if (d.hasWearSignal || idx < firstKnownIdx || idx === series.length - 1) return d.loadAu;
    const isRecent = idx >= series.length - 7;
    return isRecent ? 0 : Math.min(maxObserved, 120);
  });

  const baseEwma = runEwma(zeroFilled);
  const baseClass = classifyStatus({ ...baseEwma, trailingLayoffDays });
  const consEwma = runEwma(conservativeFilled);
  const consClass = classifyStatus({ ...consEwma, trailingLayoffDays });

  const hasInteriorGaps = series.some(
    (d, idx) => !d.hasWearSignal && idx > firstKnownIdx && idx < series.length - 1,
  );
  const uncertain =
    hasInteriorGaps &&
    (baseClass.status !== consClass.status || baseClass.caution !== consClass.caution);

  return {
    dailyLoadAu: options.todayLoadAu,
    zoneMinutes: options.todayZones,
    ctl: Math.round(baseEwma.ctl * 10) / 10,
    atl: Math.round(baseEwma.atl * 10) / 10,
    tsb: Math.round(baseClass.tsb * 10) / 10,
    acwr: Math.round(baseClass.acwr * 100) / 100,
    status: uncertain ? null : baseClass.status,
    trailingLayoffDays,
    daysSinceWorkout,
    daysSinceHard,
    monotony,
    strain,
    uncertain,
    limited,
    caution: uncertain ? false : baseClass.caution,
    cautionReasons: uncertain ? [] : baseClass.cautionReasons,
    vo2Max: vo2.latest,
    vo2Trend: vo2.trend,
  };
}
