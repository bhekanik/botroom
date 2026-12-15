import { summarizeSleep } from './sleep.ts';
import { dedupeCumulativeMinutes, dedupeCumulativeSum, resolveSourceOrder } from './sources.ts';
import { dayBoundsMs, sleepWindowBoundsMs } from './time.ts';
import { computeDailyWorkoutsLoad, detectAmbientWorkouts, estimateHrMax } from './training-load.ts';
import type { AppleHealthConfig, CanonicalHealthSample } from './types.ts';
import { HK_TYPES, extractOvernightHrv, selectDailyVitalAverage } from './vitals.ts';

export type CheckinRecord = {
  localDate: string;
  stress: number | null;
  soreness: number | null;
  energy: number | null;
  mood: number | null;
  notes: string | null;
};

export type RawDaySlice = {
  localDate: string;
  sleep: ReturnType<typeof summarizeSleep>;
  hrvAvg: number | null;
  hrvMetric: 'rmssd' | 'sdnn' | null;
  hrvSampleCount: number;
  hrvSource: string | null;
  rhrAvg: number | null;
  rhrSource: string | null;
  respiratoryRate: number | null;
  respSource: string | null;
  oxygenSaturationPct: number | null;
  spo2Source: string | null;
  sleepingTempAvg: number | null;
  tempSource: string | null;
  steps: number;
  activeEnergyKcal: number;
  basalEnergyKcal: number;
  distanceMeters: number;
  exerciseMinutes: number;
  dailyLoadAu: number;
  zoneMinutes: [number, number, number, number, number];
  workoutMinutes: number;
  workoutCount: number;
  workoutTypes: string[];
  vo2Max: number | null;
  bodyMassKg: number | null;
  hasMorningWearSignals: boolean;
  hasWearSignal: boolean;
  checkin: CheckinRecord | null;
};

export function extractRawDays(options: {
  allDates: readonly string[];
  timezone: string;
  currentYear: number;
  config: AppleHealthConfig;
  samples: readonly CanonicalHealthSample[];
  checkinsByDate: ReadonlyMap<string, CheckinRecord>;
  rpeByWorkoutStartAt: ReadonlyMap<number, number>;
}): RawDaySlice[] {
  const sleepOrder = resolveSourceOrder(options.config.sourcePriorityByMetric, 'sleep');
  const vitalsOrder = resolveSourceOrder(options.config.sourcePriorityByMetric, 'vitals');
  const stepsOrder = resolveSourceOrder(options.config.sourcePriorityByMetric, 'steps');
  const workoutsOrder = resolveSourceOrder(options.config.sourcePriorityByMetric, 'workouts');
  const hrMax = estimateHrMax(options.config.birthYear, options.config.sex, options.currentYear);

  const byType = new Map<string, CanonicalHealthSample[]>();
  const workoutSamples: CanonicalHealthSample[] = [];
  for (const s of options.samples) {
    if (s.sampleClass === 'workout' || s.type.startsWith('workout_')) {
      workoutSamples.push(s);
    } else {
      const list = byType.get(s.type);
      if (list) list.push(s);
      else byType.set(s.type, [s]);
    }
  }

  const sliceIn = (type: string, startMs: number, endMs: number): CanonicalHealthSample[] => {
    const list = byType.get(type);
    if (!list) return [];
    return list.filter((s) => s.endAt > startMs && s.startAt < endMs);
  };

  const rawDays: RawDaySlice[] = [];
  for (const date of options.allDates) {
    const dayBounds = dayBoundsMs(date, options.timezone);
    const sleepBounds = sleepWindowBoundsMs(date, options.timezone);
    const sleepRaw = sliceIn(HK_TYPES.sleepAnalysis, sleepBounds.startMs, sleepBounds.endMs);
    const sleep = summarizeSleep(sleepRaw, sleepOrder, options.timezone);

    const sleepSpan =
      sleep && sleep.lastAsleepEndMs != null
        ? {
            startMs: sleep.lastAsleepEndMs - Math.max(sleep.mainSessionMinutes, 180) * 60_000,
            endMs: sleep.lastAsleepEndMs,
          }
        : null;

    const hrv = extractOvernightHrv({
      rmssdSamples: sliceIn(HK_TYPES.hrvRmssd, sleepBounds.startMs, sleepBounds.endMs),
      sdnnSamples: sliceIn(HK_TYPES.hrvSdnn, sleepBounds.startMs, sleepBounds.endMs),
      sleepSpan,
      order: vitalsOrder,
    });
    const rhr = selectDailyVitalAverage(
      sliceIn(HK_TYPES.restingHeartRate, dayBounds.startMs, dayBounds.endMs),
      vitalsOrder,
    );
    const resp = selectDailyVitalAverage(
      sliceIn(HK_TYPES.respiratoryRate, sleepBounds.startMs, sleepBounds.endMs),
      vitalsOrder,
    );
    const spo2 = selectDailyVitalAverage(
      sliceIn(HK_TYPES.oxygenSaturation, sleepBounds.startMs, sleepBounds.endMs),
      vitalsOrder,
      true,
    );
    const temp = selectDailyVitalAverage(
      sliceIn(HK_TYPES.wristTemperature, sleepBounds.startMs, sleepBounds.endMs),
      vitalsOrder,
    );

    const steps = Math.round(
      dedupeCumulativeSum(
        sliceIn(HK_TYPES.stepCount, dayBounds.startMs, dayBounds.endMs),
        stepsOrder,
      ),
    );
    const activeEnergyKcal = Math.round(
      dedupeCumulativeSum(
        sliceIn(HK_TYPES.activeEnergy, dayBounds.startMs, dayBounds.endMs),
        stepsOrder,
      ),
    );
    const basalEnergyKcal = Math.round(
      dedupeCumulativeSum(
        sliceIn(HK_TYPES.basalEnergy, dayBounds.startMs, dayBounds.endMs),
        stepsOrder,
      ),
    );
    const distanceSamples = [
      ...sliceIn(HK_TYPES.distanceWalkingRunning, dayBounds.startMs, dayBounds.endMs),
      ...sliceIn(HK_TYPES.distanceCycling, dayBounds.startMs, dayBounds.endMs),
      ...sliceIn(HK_TYPES.distanceSwimming, dayBounds.startMs, dayBounds.endMs),
    ];
    const distanceMeters = Math.round(dedupeCumulativeSum(distanceSamples, stepsOrder));
    const exerciseSamples = sliceIn(HK_TYPES.exerciseTime, dayBounds.startMs, dayBounds.endMs);
    const exerciseMinutes = Math.round(dedupeCumulativeMinutes(exerciseSamples, stepsOrder));

    const dayWorkouts = workoutSamples.filter(
      (w) => w.startAt >= dayBounds.startMs && w.startAt < dayBounds.endMs,
    );
    const ambient = detectAmbientWorkouts({
      exerciseSamples,
      distanceSamples,
      existingWorkouts: dayWorkouts,
    });
    const dayHr = sliceIn(HK_TYPES.heartRate, dayBounds.startMs, dayBounds.endMs);
    const load = computeDailyWorkoutsLoad({
      workouts: [...dayWorkouts, ...ambient],
      hrSamples: dayHr,
      rpeByStartAt: options.rpeByWorkoutStartAt,
      workoutSourceOrder: workoutsOrder,
      vitalsSourceOrder: vitalsOrder,
      hrMax,
      rhrFallback: rhr.value ?? 60,
    });

    const vo2 = selectDailyVitalAverage(
      sliceIn(HK_TYPES.vo2Max, dayBounds.startMs, dayBounds.endMs),
      vitalsOrder,
    );
    const mass = selectDailyVitalAverage(
      sliceIn(HK_TYPES.bodyMass, dayBounds.startMs, dayBounds.endMs),
      vitalsOrder,
    );

    const morningCutMs = dayBounds.startMs + 6 * 3_600_000;
    const hasMorningWearSignals =
      dayHr.some((h) => h.startAt >= morningCutMs) || steps > 250 || activeEnergyKcal > 40;
    const hasWearSignal = Boolean(
      (sleep && sleep.totalMinutes > 0) ||
      hrv.avgMs != null ||
      rhr.value != null ||
      steps > 0 ||
      activeEnergyKcal > 0 ||
      load.workoutMinutes > 0 ||
      dayHr.length > 0,
    );

    rawDays.push({
      localDate: date,
      sleep,
      hrvAvg: hrv.avgMs,
      hrvMetric: hrv.metric,
      hrvSampleCount: hrv.sampleCount,
      hrvSource: hrv.source,
      rhrAvg: rhr.value,
      rhrSource: rhr.source,
      respiratoryRate: resp.value,
      respSource: resp.source,
      oxygenSaturationPct: spo2.value,
      spo2Source: spo2.source,
      sleepingTempAvg: temp.value,
      tempSource: temp.source,
      steps,
      activeEnergyKcal,
      basalEnergyKcal,
      distanceMeters,
      exerciseMinutes,
      dailyLoadAu: load.dailyLoadAu,
      zoneMinutes: load.zoneMinutes,
      workoutMinutes: load.workoutMinutes,
      workoutCount: load.dedupedWorkouts.length,
      workoutTypes: load.workoutTypes,
      vo2Max: vo2.value,
      bodyMassKg: mass.value,
      hasMorningWearSignals,
      hasWearSignal,
      checkin: options.checkinsByDate.get(date) ?? null,
    });
  }
  return rawDays;
}
