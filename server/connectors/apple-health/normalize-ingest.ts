import { createHash } from 'node:crypto';
import type { CanonicalHealthSample, SyncChangePageInput } from './types.ts';
import { HK_TYPES } from './vitals.ts';

const HAE_METRIC_MAP: Readonly<Record<string, { type: string; defaultUnit: string }>> = {
  heart_rate_variability: { type: HK_TYPES.hrvSdnn, defaultUnit: 'ms' },
  heart_rate_variability_sdnn: { type: HK_TYPES.hrvSdnn, defaultUnit: 'ms' },
  heart_rate_variability_rmssd: { type: HK_TYPES.hrvRmssd, defaultUnit: 'ms' },
  resting_heart_rate: { type: HK_TYPES.restingHeartRate, defaultUnit: 'bpm' },
  heart_rate: { type: HK_TYPES.heartRate, defaultUnit: 'bpm' },
  respiratory_rate: { type: HK_TYPES.respiratoryRate, defaultUnit: 'count/min' },
  blood_oxygen_saturation: { type: HK_TYPES.oxygenSaturation, defaultUnit: '%' },
  oxygen_saturation: { type: HK_TYPES.oxygenSaturation, defaultUnit: '%' },
  apple_sleeping_wrist_temperature: { type: HK_TYPES.wristTemperature, defaultUnit: 'degC' },
  sleeping_wrist_temperature: { type: HK_TYPES.wristTemperature, defaultUnit: 'degC' },
  step_count: { type: HK_TYPES.stepCount, defaultUnit: 'count' },
  steps: { type: HK_TYPES.stepCount, defaultUnit: 'count' },
  active_energy: { type: HK_TYPES.activeEnergy, defaultUnit: 'kcal' },
  active_energy_burned: { type: HK_TYPES.activeEnergy, defaultUnit: 'kcal' },
  basal_energy_burned: { type: HK_TYPES.basalEnergy, defaultUnit: 'kcal' },
  walking_running_distance: { type: HK_TYPES.distanceWalkingRunning, defaultUnit: 'm' },
  distance_walking_running: { type: HK_TYPES.distanceWalkingRunning, defaultUnit: 'm' },
  cycling_distance: { type: HK_TYPES.distanceCycling, defaultUnit: 'm' },
  swimming_distance: { type: HK_TYPES.distanceSwimming, defaultUnit: 'm' },
  apple_exercise_time: { type: HK_TYPES.exerciseTime, defaultUnit: 'min' },
  vo2_max: { type: HK_TYPES.vo2Max, defaultUnit: 'mL/kg/min' },
  weight_body_mass: { type: HK_TYPES.bodyMass, defaultUnit: 'kg' },
  body_mass: { type: HK_TYPES.bodyMass, defaultUnit: 'kg' },
};

const SLEEP_STAGE_MAP: Readonly<Record<string, number>> = {
  inbed: 0,
  in_bed: 0,
  asleep: 1,
  asleep_unspecified: 1,
  awake: 2,
  core: 3,
  asleep_core: 3,
  deep: 4,
  asleep_deep: 4,
  rem: 5,
  asleep_rem: 5,
};

const WORKOUT_NAME_TO_TYPE: Readonly<Record<string, number>> = {
  running: 37,
  outdoor_run: 37,
  indoor_run: 37,
  walking: 52,
  outdoor_walk: 52,
  indoor_walk: 52,
  cycling: 13,
  outdoor_cycle: 13,
  indoor_cycle: 13,
  swimming: 46,
  rowing: 35,
  hiking: 24,
  elliptical: 16,
  yoga: 57,
  pilates: 66,
  barre: 58,
  core_training: 59,
  functional_strength_training: 20,
  traditional_strength_training: 50,
  strength_training: 50,
  high_intensity_interval_training: 63,
  hiit: 63,
  stair_climbing: 44,
  tai_chi: 72,
  cooldown: 75,
  pickleball: 77,
};

function deterministicUuid(parts: readonly (string | number | null | undefined)[]): string {
  const hash = createHash('sha256')
    .update(parts.map((p) => String(p ?? '')).join('\0'))
    .digest('hex');
  return `hae_${hash.slice(0, 32)}`;
}

export function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/, '$1T$2')
    .replace(/\s+([+-]\d{2})(\d{2})$/, '$1:$2')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  if (raw && typeof raw === 'object' && 'qty' in raw) {
    return toNumber((raw as { qty?: unknown }).qty);
  }
  return null;
}

function unitScale(type: string, value: number, unit: string): { value: number; unit: string } {
  const u = unit.trim().toLowerCase();
  if (type === HK_TYPES.activeEnergy || type === HK_TYPES.basalEnergy) {
    if (u === 'kj') return { value: value / 4.184, unit: 'kcal' };
  }
  if (
    type === HK_TYPES.distanceWalkingRunning ||
    type === HK_TYPES.distanceCycling ||
    type === HK_TYPES.distanceSwimming
  ) {
    if (u === 'km') return { value: value * 1000, unit: 'm' };
    if (u === 'mi') return { value: value * 1609.344, unit: 'm' };
  }
  if (type === HK_TYPES.bodyMass) {
    if (u === 'lb' || u === 'lbs') return { value: value * 0.45359237, unit: 'kg' };
  }
  if (type === HK_TYPES.wristTemperature) {
    if (u === 'degf' || u === 'f' || u === '°f') {
      return { value: ((value - 32) * 5) / 9, unit: 'degC' };
    }
  }
  return { value, unit: unit || '' };
}

function parseSleepMetricPoints(
  points: readonly Record<string, unknown>[],
  out: CanonicalHealthSample[],
): void {
  for (const pt of points) {
    const sourceName = typeof pt.source === 'string' ? pt.source : null;
    const sourceBundleId = typeof pt.sourceBundleId === 'string' ? pt.sourceBundleId : null;
    const rawStage = typeof pt.value === 'string' ? pt.value.trim().toLowerCase() : null;
    if (rawStage && rawStage in SLEEP_STAGE_MAP) {
      const startAt = parseTimestampMs(pt.startDate ?? pt.start ?? pt.date);
      const endAt = parseTimestampMs(pt.endDate ?? pt.end);
      if (startAt != null && endAt != null && endAt > startAt) {
        const categoryValue = SLEEP_STAGE_MAP[rawStage]!;
        out.push({
          sampleUuid:
            typeof pt.id === 'string' && pt.id
              ? pt.id
              : deterministicUuid([
                  HK_TYPES.sleepAnalysis,
                  startAt,
                  endAt,
                  categoryValue,
                  sourceName,
                ]),
          type: HK_TYPES.sleepAnalysis,
          sampleClass: 'category',
          startAt,
          endAt,
          value: (endAt - startAt) / 60_000,
          unit: 'min',
          categoryValue,
          sourceName,
          sourceBundleId,
        });
      }
      continue;
    }

    const sleepStart = parseTimestampMs(pt.sleepStart ?? pt.inBedStart ?? pt.date);
    const sleepEnd = parseTimestampMs(pt.sleepEnd ?? pt.inBedEnd);
    const inBedStart = parseTimestampMs(pt.inBedStart) ?? sleepStart;
    const inBedEnd = parseTimestampMs(pt.inBedEnd) ?? sleepEnd;
    if (sleepStart == null) continue;

    const addHoursBlock = (
      offsetMs: number,
      hoursRaw: unknown,
      categoryValue: number,
      tag: string,
    ): number => {
      const hrs = toNumber(hoursRaw);
      if (hrs == null || hrs <= 0) return offsetMs;
      const durMs = Math.round(hrs * 3_600_000);
      const s = sleepStart + offsetMs;
      const e = s + durMs;
      out.push({
        sampleUuid: deterministicUuid([HK_TYPES.sleepAnalysis, 'agg', tag, s, e, sourceName]),
        type: HK_TYPES.sleepAnalysis,
        sampleClass: 'category',
        startAt: s,
        endAt: e,
        value: hrs * 60,
        unit: 'min',
        categoryValue,
        sourceName,
        sourceBundleId,
      });
      return offsetMs + durMs;
    };

    if (inBedStart != null && inBedEnd != null && inBedEnd > inBedStart) {
      out.push({
        sampleUuid: deterministicUuid([
          HK_TYPES.sleepAnalysis,
          'inbed',
          inBedStart,
          inBedEnd,
          sourceName,
        ]),
        type: HK_TYPES.sleepAnalysis,
        sampleClass: 'category',
        startAt: inBedStart,
        endAt: inBedEnd,
        value: (inBedEnd - inBedStart) / 60_000,
        unit: 'min',
        categoryValue: 0,
        sourceName,
        sourceBundleId,
      });
    }

    let cursor = 0;
    const hasStages =
      (toNumber(pt.core) ?? 0) > 0 || (toNumber(pt.deep) ?? 0) > 0 || (toNumber(pt.rem) ?? 0) > 0;
    if (hasStages) {
      cursor = addHoursBlock(cursor, pt.core, 3, 'core');
      cursor = addHoursBlock(cursor, pt.deep, 4, 'deep');
      cursor = addHoursBlock(cursor, pt.rem, 5, 'rem');
      addHoursBlock(cursor, pt.awake, 2, 'awake');
    } else if ((toNumber(pt.asleep ?? pt.totalSleep) ?? 0) > 0) {
      addHoursBlock(0, pt.asleep ?? pt.totalSleep, 1, 'asleep');
    }
  }
}

export function parseHealthAutoExportPayload(payload: unknown): CanonicalHealthSample[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as Record<
    string,
    unknown
  >;
  const out: CanonicalHealthSample[] = [];

  if (Array.isArray(data.samples)) {
    for (const raw of data.samples) {
      const normalized = normalizeCanonicalSample(raw);
      if (normalized) out.push(normalized);
    }
  }

  if (Array.isArray(data.metrics)) {
    for (const metricObj of data.metrics) {
      if (!metricObj || typeof metricObj !== 'object') continue;
      const m = metricObj as Record<string, unknown>;
      const name = typeof m.name === 'string' ? m.name.trim().toLowerCase() : '';
      const unit = typeof m.units === 'string' ? m.units : typeof m.unit === 'string' ? m.unit : '';
      const points = Array.isArray(m.data)
        ? m.data.filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        : [];
      if (name === 'sleep_analysis') {
        parseSleepMetricPoints(points, out);
        continue;
      }
      const mapped = HAE_METRIC_MAP[name];
      if (!mapped) continue;
      for (const pt of points) {
        const startAt = parseTimestampMs(pt.startDate ?? pt.start ?? pt.date);
        const rawEnd = parseTimestampMs(pt.endDate ?? pt.end);
        const val = toNumber(pt.qty ?? pt.Avg ?? pt.avg ?? pt.value);
        if (startAt == null || val == null) continue;
        const endAt = rawEnd != null && rawEnd > startAt ? rawEnd : startAt + 60_000;
        const scaled = unitScale(mapped.type, val, unit || mapped.defaultUnit);
        const sourceName = typeof pt.source === 'string' ? pt.source : null;
        const sourceBundleId = typeof pt.sourceBundleId === 'string' ? pt.sourceBundleId : null;
        out.push({
          sampleUuid:
            typeof pt.id === 'string' && pt.id
              ? pt.id
              : deterministicUuid([mapped.type, startAt, endAt, scaled.value, sourceName]),
          type: mapped.type,
          sampleClass: 'quantity',
          startAt,
          endAt,
          value: scaled.value,
          unit: scaled.unit,
          sourceName,
          sourceBundleId,
        });
      }
    }
  }

  if (Array.isArray(data.workouts)) {
    for (const wObj of data.workouts) {
      if (!wObj || typeof wObj !== 'object') continue;
      const w = wObj as Record<string, unknown>;
      const startAt = parseTimestampMs(w.start ?? w.startDate);
      const endAt = parseTimestampMs(w.end ?? w.endDate);
      const durationSec =
        toNumber(w.duration) ??
        (startAt != null && endAt != null && endAt > startAt ? (endAt - startAt) / 1000 : null);
      if (startAt == null || durationSec == null || durationSec <= 0) continue;
      const resolvedEnd = endAt != null && endAt > startAt ? endAt : startAt + durationSec * 1000;
      const rawName = typeof w.name === 'string' ? w.name.trim() : 'Other';
      const key = rawName.toLowerCase().replace(/[\s-]+/g, '_');
      const activityType = WORKOUT_NAME_TO_TYPE[key] ?? 3000;
      const energyObj = w.activeEnergyBurned ?? w.totalEnergyBurned;
      const energyVal = toNumber(energyObj);
      const energyUnit =
        energyObj && typeof energyObj === 'object' && 'units' in energyObj
          ? String((energyObj as { units?: unknown }).units ?? 'kcal')
          : 'kcal';
      const distObj = w.distance ?? w.totalDistance;
      const distVal = toNumber(distObj);
      const distUnit =
        distObj && typeof distObj === 'object' && 'units' in distObj
          ? String((distObj as { units?: unknown }).units ?? 'm')
          : 'm';
      const sourceName = typeof w.source === 'string' ? w.source : null;
      const sourceBundleId = typeof w.sourceBundleId === 'string' ? w.sourceBundleId : null;
      const avgHr = toNumber(
        w.avgHeartRate ??
          (w.heartRate && typeof w.heartRate === 'object'
            ? (w.heartRate as { avg?: unknown }).avg
            : null),
      );
      const maxHr = toNumber(
        w.maxHeartRate ??
          (w.heartRate && typeof w.heartRate === 'object'
            ? (w.heartRate as { max?: unknown }).max
            : null),
      );

      out.push({
        sampleUuid:
          typeof w.id === 'string' && w.id
            ? w.id
            : deterministicUuid(['workout', activityType, startAt, resolvedEnd, sourceName]),
        type: `workout_${activityType}`,
        sampleClass: 'workout',
        startAt,
        endAt: resolvedEnd,
        value: durationSec / 60,
        unit: 'min',
        sourceName,
        sourceBundleId,
        workout: {
          activityType,
          activityName: rawName,
          durationSec,
          totalEnergyKcal:
            energyVal != null
              ? unitScale(HK_TYPES.activeEnergy, energyVal, energyUnit).value
              : undefined,
          totalDistanceMeters:
            distVal != null
              ? unitScale(HK_TYPES.distanceWalkingRunning, distVal, distUnit).value
              : undefined,
          avgHeartRate: avgHr ?? undefined,
          maxHeartRate: maxHr ?? undefined,
        },
      });

      if (Array.isArray(w.heartRateData)) {
        for (const hr of w.heartRateData) {
          if (!hr || typeof hr !== 'object') continue;
          const h = hr as Record<string, unknown>;
          const ts = parseTimestampMs(h.date);
          const bpm = toNumber(h.Avg ?? h.qty ?? h.value);
          if (ts == null || bpm == null) continue;
          out.push({
            sampleUuid: deterministicUuid([HK_TYPES.heartRate, ts, bpm, sourceName]),
            type: HK_TYPES.heartRate,
            sampleClass: 'quantity',
            startAt: ts,
            endAt: ts + 5_000,
            value: bpm,
            unit: 'bpm',
            sourceName,
            sourceBundleId,
          });
        }
      }
    }
  }

  return out;
}

export function normalizeCanonicalSample(raw: unknown): CanonicalHealthSample | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const type = typeof r.type === 'string' ? r.type.trim() : '';
  const startAt = parseTimestampMs(r.startAt);
  const rawEnd = parseTimestampMs(r.endAt);
  const value = toNumber(r.value);
  if (!type || startAt == null || value == null) return null;
  const endAt = rawEnd != null && rawEnd >= startAt ? rawEnd : startAt;
  const unit = typeof r.unit === 'string' ? r.unit : '';
  const sampleClass =
    r.sampleClass === 'category' || r.sampleClass === 'workout' ? r.sampleClass : 'quantity';
  const sourceName = typeof r.sourceName === 'string' ? r.sourceName : null;
  const sourceBundleId = typeof r.sourceBundleId === 'string' ? r.sourceBundleId : null;
  const deviceName = typeof r.deviceName === 'string' ? r.deviceName : null;
  const categoryValue = toNumber(r.categoryValue);
  const sampleUuid =
    typeof r.sampleUuid === 'string' && r.sampleUuid.trim()
      ? r.sampleUuid.trim()
      : typeof r.hkUuid === 'string' && r.hkUuid.trim()
        ? r.hkUuid.trim()
        : deterministicUuid([
            type,
            startAt,
            endAt,
            value,
            categoryValue,
            sourceBundleId,
            sourceName,
          ]);

  const scaled = sampleClass === 'quantity' ? unitScale(type, value, unit) : { value, unit };
  const rawWorkout =
    r.workout && typeof r.workout === 'object' ? (r.workout as Record<string, unknown>) : null;
  const workout = rawWorkout
    ? {
        activityType: toNumber(rawWorkout.activityType) ?? 3000,
        activityName:
          typeof rawWorkout.activityName === 'string' ? rawWorkout.activityName : undefined,
        durationSec:
          toNumber(rawWorkout.durationSec ?? rawWorkout.duration) ??
          Math.max(0, (endAt - startAt) / 1000),
        totalDistanceMeters:
          toNumber(rawWorkout.totalDistanceMeters ?? rawWorkout.totalDistance) ?? undefined,
        totalEnergyKcal:
          toNumber(rawWorkout.totalEnergyKcal ?? rawWorkout.totalEnergyBurned) ?? undefined,
        avgHeartRate: toNumber(rawWorkout.avgHeartRate) ?? undefined,
        maxHeartRate: toNumber(rawWorkout.maxHeartRate) ?? undefined,
      }
    : null;

  return {
    sampleUuid,
    type,
    sampleClass,
    startAt,
    endAt,
    value: scaled.value,
    unit: scaled.unit,
    categoryValue,
    workout,
    sourceBundleId,
    sourceName,
    deviceName,
    tzOffsetMinutes: toNumber(r.tzOffsetMinutes),
  };
}

export function normalizeChangePages(body: unknown): SyncChangePageInput[] {
  if (!body || typeof body !== 'object') return [];
  const obj = body as Record<string, unknown>;
  const rawPages = Array.isArray(obj.pages) ? obj.pages : [obj];
  const pages: SyncChangePageInput[] = [];

  for (const item of rawPages) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const deviceId = typeof p.deviceId === 'string' && p.deviceId.trim() ? p.deviceId.trim() : '';
    const sampleType =
      typeof p.sampleType === 'string' && p.sampleType.trim() ? p.sampleType.trim() : '';
    const operationId =
      typeof p.operationId === 'string' && p.operationId.trim() ? p.operationId.trim() : '';
    if (!deviceId || !sampleType || !operationId) continue;

    const samples = Array.isArray(p.samples)
      ? p.samples
          .map(normalizeCanonicalSample)
          .filter((s): s is CanonicalHealthSample => s !== null)
      : [];
    const deletedUuids = Array.isArray(p.deletedUuids ?? p.deletedHkUuids)
      ? ((p.deletedUuids ?? p.deletedHkUuids) as unknown[]).filter(
          (u): u is string => typeof u === 'string' && u.trim().length > 0,
        )
      : [];

    pages.push({
      deviceId,
      sampleType,
      operationId,
      expectedAnchor: typeof p.expectedAnchor === 'string' ? p.expectedAnchor : null,
      newAnchor: typeof p.newAnchor === 'string' ? p.newAnchor : null,
      samples,
      deletedUuids,
    });
  }
  return pages;
}
