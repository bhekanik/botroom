import type { CanonicalHealthSample, MetricGroup } from './types.ts';

export const MANUAL_SOURCE_KEY = 'manual';
export const MANUAL_SOURCE_BUNDLE = 'com.botroom.manual';
export const DETECTED_WORKOUT_SOURCE = 'botroom_detected';

export const DEFAULT_SOURCE_ORDER = ['garmin', 'apple', 'fitbit', 'strava'];

export const DEFAULT_SOURCE_ORDER_BY_METRIC: Readonly<Record<MetricGroup, readonly string[]>> = {
  sleep: ['fitbit', 'apple'],
  vitals: ['fitbit', 'apple'],
  steps: ['apple', 'garmin', 'fitbit', 'strava'],
  workouts: ['garmin', 'apple', 'fitbit', 'strava'],
};

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  manual: 'Logged by you',
  garmin: 'Garmin',
  strava: 'Strava',
  apple: 'Apple Watch / Health',
  wahoo: 'Wahoo',
  polar: 'Polar',
  whoop: 'WHOOP',
  fitbit: 'Fitbit',
  coros: 'COROS',
  suunto: 'Suunto',
  oura: 'Oura',
};

const FITBIT_BUNDLES = ['com.fitbit', 'com.google.health', 'com.google.ios.fit'];
const FITBIT_NAMES = ['fitbit', 'google health', 'google fit'];
const BRIDGE_NAMES = ['health sync', 'sync solver', 'power sync'];
const GENERIC_WORKOUT_ACTIVITY_TYPE = 3000;
const WORKOUT_OVERLAP_THRESHOLD = 0.5;
const WORKOUT_START_TOLERANCE_MS = 10 * 60_000;

export function normalizeSource(sample: {
  sourceName?: string | null;
  sourceBundleId?: string | null;
  deviceName?: string | null;
}): { key: string; label: string; isWatch: boolean } {
  const bundle = (sample.sourceBundleId ?? '').trim().toLowerCase();
  const name = (sample.sourceName ?? '').trim();
  const nameLc = name.toLowerCase();
  const deviceLc = (sample.deviceName ?? '').trim().toLowerCase();
  const match = (needle: string) =>
    bundle.includes(needle) || nameLc.includes(needle) || deviceLc.includes(needle);

  if (
    bundle === MANUAL_SOURCE_BUNDLE ||
    bundle === 'com.lifecoachos.manual' ||
    nameLc === 'logged by you' ||
    nameLc === 'logged with coach'
  ) {
    return { key: MANUAL_SOURCE_KEY, label: SOURCE_LABELS.manual!, isWatch: false };
  }
  if (
    match('fitbit') ||
    FITBIT_BUNDLES.some((prefix) => bundle.startsWith(prefix)) ||
    FITBIT_NAMES.some((n) => nameLc.includes(n)) ||
    (BRIDGE_NAMES.some((b) => nameLc.includes(b) || bundle.includes(b.replace(/\s+/g, ''))) &&
      (deviceLc.includes('fitbit') || deviceLc.includes('air') || deviceLc === ''))
  ) {
    return { key: 'fitbit', label: SOURCE_LABELS.fitbit!, isWatch: false };
  }
  if (match('garmin') || nameLc === 'connect') {
    return { key: 'garmin', label: SOURCE_LABELS.garmin!, isWatch: false };
  }
  if (match('strava')) return { key: 'strava', label: SOURCE_LABELS.strava!, isWatch: false };
  if (match('wahoo')) return { key: 'wahoo', label: SOURCE_LABELS.wahoo!, isWatch: false };
  if (match('polar')) return { key: 'polar', label: SOURCE_LABELS.polar!, isWatch: false };
  if (match('whoop')) return { key: 'whoop', label: SOURCE_LABELS.whoop!, isWatch: false };
  if (match('coros')) return { key: 'coros', label: SOURCE_LABELS.coros!, isWatch: false };
  if (match('suunto')) return { key: 'suunto', label: SOURCE_LABELS.suunto!, isWatch: false };
  if (match('oura')) return { key: 'oura', label: SOURCE_LABELS.oura!, isWatch: false };

  if (
    bundle.startsWith('com.apple') ||
    bundle === '' ||
    nameLc.includes('apple watch') ||
    nameLc.includes('iphone') ||
    nameLc === 'health'
  ) {
    const isWatch =
      deviceLc.includes('watch') ||
      nameLc.includes('watch') ||
      bundle.includes('health.watch') ||
      bundle.includes('workout');
    return { key: 'apple', label: SOURCE_LABELS.apple!, isWatch };
  }
  return {
    key: bundle || nameLc || 'unknown',
    label: name || bundle || 'Unknown source',
    isWatch: false,
  };
}

export function sourceLabel(key: string): string {
  return SOURCE_LABELS[key] ?? key;
}

export function resolveSourceOrder(
  overrides: Partial<Record<MetricGroup, string[]>> | undefined,
  metric: MetricGroup,
): string[] {
  const custom = overrides?.[metric];
  if (custom && custom.length > 0) return custom;
  return [...DEFAULT_SOURCE_ORDER_BY_METRIC[metric]];
}

export function sourceRank(key: string, order: readonly string[]): number {
  const idx = order.indexOf(key);
  if (idx >= 0) return idx;
  if (key === 'strava') return order.length + 2;
  if (key === MANUAL_SOURCE_KEY) return order.length + 3;
  return order.length + 1;
}

export type TimeInterval = [number, number];

export function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const valid = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!valid.length) return [];
  const merged: TimeInterval[] = [[valid[0]![0], valid[0]![1]]];
  for (let i = 1; i < valid.length; i += 1) {
    const [s, e] = valid[i]!;
    const last = merged[merged.length - 1]!;
    if (s <= last[1]) {
      if (e > last[1]) last[1] = e;
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

export function unionDurationMs(intervals: TimeInterval[]): number {
  return mergeIntervals(intervals).reduce((sum, [s, e]) => sum + (e - s), 0);
}

export function subtractIntervals(
  target: TimeInterval,
  blockers: readonly TimeInterval[],
): TimeInterval[] {
  let remaining: TimeInterval[] = [target];
  for (const [bs, be] of blockers) {
    if (be <= target[0] || bs >= target[1]) continue;
    const next: TimeInterval[] = [];
    for (const [rs, re] of remaining) {
      if (be <= rs || bs >= re) {
        next.push([rs, re]);
        continue;
      }
      if (bs > rs) next.push([rs, bs]);
      if (be < re) next.push([be, re]);
    }
    remaining = next;
    if (!remaining.length) break;
  }
  return remaining;
}

export function dedupeCumulativeSum(
  samples: readonly CanonicalHealthSample[],
  order: readonly string[],
): number {
  const annotated = samples
    .filter((s) => Number.isFinite(s.value) && s.value > 0)
    .map((s) => {
      const src = normalizeSource(s);
      const baseRank = sourceRank(src.key, order);
      const subRank = src.key === 'apple' ? (src.isWatch ? 0 : 1) : 0;
      const lane = src.key === 'apple' ? (src.isWatch ? 'apple:watch' : 'apple:phone') : src.key;
      const start = s.startAt;
      const end = s.endAt > s.startAt ? s.endAt : s.startAt + 60_000;
      return { sample: s, lane, rank: baseRank * 10 + subRank, start, end };
    })
    .sort((a, b) => a.rank - b.rank || a.start - b.start || b.end - a.end);

  const byLane = new Map<string, { rank: number; items: typeof annotated }>();
  for (const item of annotated) {
    const group = byLane.get(item.lane);
    if (group) group.items.push(item);
    else byLane.set(item.lane, { rank: item.rank, items: [item] });
  }

  const orderedLanes = [...byLane.values()].sort((a, b) => a.rank - b.rank);
  let claimed: TimeInterval[] = [];
  let total = 0;

  for (const lane of orderedLanes) {
    const laneIntervals: TimeInterval[] = [];
    const sameLaneClaimed: TimeInterval[] = [];
    for (const item of lane.items) {
      const dur = item.end - item.start;
      const afterHigher = subtractIntervals([item.start, item.end], claimed);
      const afterSame = afterHigher.flatMap((seg) => subtractIntervals(seg, sameLaneClaimed));
      const uncoveredMs = afterSame.reduce((acc, [s, e]) => acc + (e - s), 0);
      if (uncoveredMs > 0) {
        total += item.sample.value * (uncoveredMs / dur);
        for (const seg of afterSame) {
          sameLaneClaimed.push(seg);
          laneIntervals.push(seg);
        }
      }
    }
    if (laneIntervals.length) {
      claimed = mergeIntervals([...claimed, ...laneIntervals]);
    }
  }
  return total;
}

export function dedupeCumulativeMinutes(
  samples: readonly CanonicalHealthSample[],
  order: readonly string[],
): number {
  const intervals: TimeInterval[] = [];
  const sorted = [...samples]
    .filter((s) => s.endAt > s.startAt)
    .map((s) => {
      const src = normalizeSource(s);
      return { s, rank: sourceRank(src.key, order) };
    })
    .sort((a, b) => a.rank - b.rank || a.s.startAt - b.s.startAt);
  for (const item of sorted) {
    intervals.push([item.s.startAt, item.s.endAt]);
  }
  return unionDurationMs(intervals) / 60_000;
}

function workoutActivityType(s: CanonicalHealthSample): number | null {
  if (s.workout?.activityType != null && Number.isFinite(s.workout.activityType)) {
    return s.workout.activityType;
  }
  const m = /^workout_(\d+)$/.exec(s.type);
  return m ? Number(m[1]) : null;
}

function coveredFraction(target: TimeInterval, others: readonly TimeInterval[]): number {
  const dur = target[1] - target[0];
  if (dur <= 0) return 0;
  const remaining = subtractIntervals(target, others);
  const uncovered = remaining.reduce((acc, [s, e]) => acc + (e - s), 0);
  return Math.max(0, Math.min(1, (dur - uncovered) / dur));
}

export function dedupeWorkoutsBySource(
  workouts: readonly CanonicalHealthSample[],
  order: readonly string[],
): CanonicalHealthSample[] {
  const keyed = workouts
    .filter((w) => w.endAt > w.startAt)
    .map((w) => {
      const src = normalizeSource(w);
      const detected = w.sourceName === DETECTED_WORKOUT_SOURCE;
      return {
        w,
        key: src.key,
        detected,
        rank: detected ? Number.POSITIVE_INFINITY : sourceRank(src.key, order),
      };
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.w.startAt - b.w.startAt ||
        b.w.endAt - b.w.startAt - (a.w.endAt - a.w.startAt),
    );

  const kept: Array<{ w: CanonicalHealthSample; key: string; detected: boolean }> = [];
  for (const x of keyed) {
    if (x.detected) {
      const hit = kept.some(
        (k) => !k.detected && x.w.startAt < k.w.endAt && x.w.endAt > k.w.startAt,
      );
      if (!hit) kept.push(x);
      continue;
    }
    const otherSources = kept.filter((k) => !k.detected && k.key !== x.key);
    const otherIntervals: TimeInterval[] = otherSources.map((k) => [k.w.startAt, k.w.endAt]);
    const frac = coveredFraction([x.w.startAt, x.w.endAt], otherIntervals);
    const nearDuplicate = otherSources.some(
      (k) =>
        Math.abs(k.w.startAt - x.w.startAt) <= WORKOUT_START_TOLERANCE_MS &&
        x.w.startAt < k.w.endAt &&
        x.w.endAt > k.w.startAt &&
        Math.max(
          coveredFraction([x.w.startAt, x.w.endAt], [[k.w.startAt, k.w.endAt]]),
          coveredFraction([k.w.startAt, k.w.endAt], [[x.w.startAt, x.w.endAt]]),
        ) >= WORKOUT_OVERLAP_THRESHOLD,
    );

    if (frac < WORKOUT_OVERLAP_THRESHOLD && !nearDuplicate) {
      kept.push(x);
      continue;
    }

    const donorType = workoutActivityType(x.w);
    if (donorType != null && donorType !== GENERIC_WORKOUT_ACTIVITY_TYPE) {
      const absorber = otherSources.find(
        (k) =>
          k.key !== MANUAL_SOURCE_KEY &&
          workoutActivityType(k.w) === GENERIC_WORKOUT_ACTIVITY_TYPE &&
          x.w.startAt < k.w.endAt &&
          x.w.endAt > k.w.startAt,
      );
      if (absorber) {
        absorber.w = {
          ...absorber.w,
          type: `workout_${donorType}`,
          workout: absorber.w.workout
            ? { ...absorber.w.workout, activityType: donorType }
            : absorber.w.workout,
        };
      }
    }
  }
  return kept.map((k) => k.w);
}

export function selectWinningSource<T extends CanonicalHealthSample>(
  samples: readonly T[],
  order: readonly string[],
): { source: string | null; samples: T[] } {
  if (!samples.length) return { source: null, samples: [] };
  const grouped = new Map<string, T[]>();
  for (const s of samples) {
    const key = normalizeSource(s).key;
    const list = grouped.get(key);
    if (list) list.push(s);
    else grouped.set(key, [s]);
  }
  const ranked = [...grouped.keys()].sort((a, b) => sourceRank(a, order) - sourceRank(b, order));
  const winner = ranked[0]!;
  return { source: winner, samples: grouped.get(winner)! };
}
