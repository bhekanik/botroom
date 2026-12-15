import {
  MANUAL_SOURCE_KEY,
  mergeIntervals,
  normalizeSource,
  sourceRank,
  unionDurationMs,
} from './sources.ts';
import type { TimeInterval } from './sources.ts';
import { localMinutesOfDay } from './time.ts';
import type {
  CanonicalHealthSample,
  NightStatus,
  SleepScoreBreakdown,
  SleepStagesSummary,
} from './types.ts';

export const MAIN_SLEEP_MIN_MINUTES = 180;
const SESSION_GAP_MS = 60 * 60_000;
const SLEEP_END_MIN_GAP_MS = 30 * 60_000;
const SLEEP_END_MAX_GAP_MS = 12 * 60 * 60_000;
const ASLEEP_VALUES = new Set([1, 3, 4, 5]);

function asleepIntervalsOf(samples: readonly CanonicalHealthSample[]): TimeInterval[] {
  return samples
    .filter((s) => s.endAt > s.startAt && ASLEEP_VALUES.has(s.categoryValue ?? -1))
    .map((s): TimeInterval => [s.startAt, s.endAt]);
}

function splitSessions(samples: readonly CanonicalHealthSample[]): CanonicalHealthSample[][] {
  const sorted = [...samples]
    .filter((s) => s.endAt > s.startAt)
    .sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt);
  if (!sorted.length) return [];
  const sessions: CanonicalHealthSample[][] = [[sorted[0]!]];
  let maxEnd = sorted[0]!.endAt;
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    if (cur.startAt - maxEnd > SESSION_GAP_MS) {
      sessions.push([cur]);
      maxEnd = cur.endAt;
    } else {
      sessions[sessions.length - 1]!.push(cur);
      if (cur.endAt > maxEnd) maxEnd = cur.endAt;
    }
  }
  return sessions;
}

export function selectNightSleepSamples(
  samples: readonly CanonicalHealthSample[],
  order: readonly string[],
): { source: string | null; samples: CanonicalHealthSample[] } {
  const valid = samples.filter((s) => s.endAt > s.startAt);
  if (!valid.length) return { source: null, samples: [] };

  const grouped = new Map<string, CanonicalHealthSample[]>();
  for (const s of valid) {
    const key = normalizeSource(s).key;
    const list = grouped.get(key);
    if (list) list.push(s);
    else grouped.set(key, [s]);
  }

  const manual = grouped.get(MANUAL_SOURCE_KEY);
  if (manual && unionDurationMs(asleepIntervalsOf(manual)) > 0) {
    return { source: MANUAL_SOURCE_KEY, samples: manual };
  }

  const candidates = [...grouped.entries()]
    .map(([key, list]) => ({
      key,
      list,
      rank: sourceRank(key, order),
      asleepMinutes: unionDurationMs(asleepIntervalsOf(list)) / 60_000,
    }))
    .filter((c) => c.asleepMinutes > 0);

  if (!candidates.length) return { source: null, samples: [] };

  const fullNights = candidates
    .filter((c) => c.asleepMinutes >= MAIN_SLEEP_MIN_MINUTES)
    .sort((a, b) => a.rank - b.rank || b.asleepMinutes - a.asleepMinutes);

  if (fullNights.length) {
    return { source: fullNights[0]!.key, samples: fullNights[0]!.list };
  }

  candidates.sort((a, b) => a.rank - b.rank || b.asleepMinutes - a.asleepMinutes);
  return { source: candidates[0]!.key, samples: candidates[0]!.list };
}

function stageMinutes(samples: readonly CanonicalHealthSample[], categoryValue: number): number {
  const intervals: TimeInterval[] = samples
    .filter((s) => s.categoryValue === categoryValue && s.endAt > s.startAt)
    .map((s) => [s.startAt, s.endAt]);
  return unionDurationMs(intervals) / 60_000;
}

export function summarizeSleep(
  samples: readonly CanonicalHealthSample[],
  order: readonly string[],
  timeZone: string,
): SleepStagesSummary | null {
  const selected = selectNightSleepSamples(samples, order);
  if (!selected.source || !selected.samples.length) return null;

  const chosen = selected.samples;
  const totalMinutes = unionDurationMs(asleepIntervalsOf(chosen)) / 60_000;
  if (totalMinutes <= 0) return null;

  const sessions = splitSessions(chosen);
  let mainSession = sessions[0] ?? chosen;
  let mainSleepMinutes = 0;
  for (const session of sessions) {
    const mins = unionDurationMs(asleepIntervalsOf(session)) / 60_000;
    if (mins > mainSleepMinutes) {
      mainSleepMinutes = mins;
      mainSession = session;
    }
  }

  const mainAsleepMerged = mergeIntervals(asleepIntervalsOf(mainSession));
  const onsetMs = mainAsleepMerged[0]?.[0] ?? null;
  const wakeMs = mainAsleepMerged[mainAsleepMerged.length - 1]?.[1] ?? null;

  const inBedIntervals: TimeInterval[] = mainSession
    .filter((s) => s.categoryValue === 0 && s.endAt > s.startAt)
    .map((s) => [s.startAt, s.endAt]);
  const allMainIntervals: TimeInterval[] = mainSession
    .filter((s) => s.endAt > s.startAt)
    .map((s) => [s.startAt, s.endAt]);

  const rawInBedMinutes = inBedIntervals.length
    ? unionDurationMs(inBedIntervals) / 60_000
    : unionDurationMs(allMainIntervals) / 60_000;
  const isManual = selected.source === MANUAL_SOURCE_KEY;
  const timeInBedMinutes =
    !isManual && rawInBedMinutes > 0 ? Math.max(rawInBedMinutes, mainSleepMinutes) : null;
  const efficiencyPct =
    timeInBedMinutes && timeInBedMinutes > 0
      ? Math.round((mainSleepMinutes / timeInBedMinutes) * 1000) / 10
      : null;

  const allAsleepMerged = mergeIntervals(asleepIntervalsOf(chosen));
  const lastAsleepEndMs = allAsleepMerged[allAsleepMerged.length - 1]?.[1] ?? null;

  return {
    totalMinutes: Math.round(totalMinutes * 10) / 10,
    mainSessionMinutes: Math.round(mainSleepMinutes * 10) / 10,
    timeInBedMinutes: timeInBedMinutes != null ? Math.round(timeInBedMinutes * 10) / 10 : null,
    efficiencyPct,
    coreMinutes: Math.round(stageMinutes(chosen, 3) * 10) / 10,
    deepMinutes: Math.round(stageMinutes(chosen, 4) * 10) / 10,
    remMinutes: Math.round(stageMinutes(chosen, 5) * 10) / 10,
    awakeMinutes: Math.round(stageMinutes(chosen, 2) * 10) / 10,
    unspecifiedMinutes: Math.round(stageMinutes(chosen, 1) * 10) / 10,
    napMinutes: Math.round(Math.max(0, totalMinutes - mainSleepMinutes) * 10) / 10,
    onsetMinute: onsetMs != null ? Math.round(localMinutesOfDay(onsetMs, timeZone)) : null,
    wakeMinute: wakeMs != null ? Math.round(localMinutesOfDay(wakeMs, timeZone)) : null,
    lastAsleepEndMs,
    source: selected.source,
    isManual,
  };
}

export function computeSleepScore(
  sleep: SleepStagesSummary | null,
  prior7dTotalMinutes: readonly number[],
): SleepScoreBreakdown {
  if (!sleep || sleep.totalMinutes <= 0) {
    return {
      score: null,
      durationScore: null,
      efficiencyScore: null,
      consistencyScore: null,
      omittedReasons: { sleep: 'no_sleep_recorded' },
    };
  }

  const omittedReasons: Record<string, string> = {};
  const durationScore = Math.min(sleep.totalMinutes / 420, 1) * 100;

  let efficiencyScore: number | null = null;
  if (sleep.isManual) {
    omittedReasons.efficiency = 'manual_entry_no_efficiency_evidence';
  } else if (sleep.timeInBedMinutes == null || sleep.timeInBedMinutes <= 0) {
    omittedReasons.efficiency = 'missing_time_in_bed';
  } else {
    efficiencyScore = Math.min(sleep.mainSessionMinutes / sleep.timeInBedMinutes / 0.85, 1) * 100;
  }

  const validPrior = prior7dTotalMinutes.filter((m) => Number.isFinite(m) && m > 0);
  let consistencyScore: number | null = null;
  if (validPrior.length < 3) {
    omittedReasons.consistency = 'insufficient_history';
  } else {
    const mean = validPrior.reduce((a, b) => a + b, 0) / validPrior.length;
    const variance = validPrior.reduce((acc, m) => acc + (m - mean) ** 2, 0) / validPrior.length;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
    consistencyScore = Math.max(0, Math.min(100, (1 - cv / 0.3) * 100));
  }

  let weighted = durationScore * 0.4;
  let weightSum = 0.4;
  if (efficiencyScore != null) {
    weighted += efficiencyScore * 0.3;
    weightSum += 0.3;
  }
  if (consistencyScore != null) {
    weighted += consistencyScore * 0.3;
    weightSum += 0.3;
  }

  return {
    score: Math.round(weighted / weightSum),
    durationScore: Math.round(durationScore),
    efficiencyScore: efficiencyScore != null ? Math.round(efficiencyScore) : null,
    consistencyScore: consistencyScore != null ? Math.round(consistencyScore) : null,
    omittedReasons,
  };
}

export function detectSleepEnd(sleep: SleepStagesSummary | null, nowMs: number): boolean {
  if (!sleep || sleep.lastAsleepEndMs == null) return false;
  if (sleep.mainSessionMinutes < MAIN_SLEEP_MIN_MINUTES) return false;
  const gap = nowMs - sleep.lastAsleepEndMs;
  return gap >= SLEEP_END_MIN_GAP_MS && gap <= SLEEP_END_MAX_GAP_MS;
}

export function computeNightStatus(options: {
  sleep: SleepStagesSummary | null;
  localDate: string;
  todayLocalDate: string;
  nowMs: number;
  timeZone: string;
  lastSyncAt: number | null;
  hasMorningWearSignals: boolean;
}): NightStatus {
  if (options.sleep && options.sleep.totalMinutes > 0) return 'landed';
  if (options.localDate < options.todayLocalDate) return 'absent';
  const minsOfDay = localMinutesOfDay(options.nowMs, options.timeZone);
  const syncedRecently =
    options.lastSyncAt != null && options.nowMs - options.lastSyncAt <= 90 * 60_000;
  if (minsOfDay >= 10 * 60 || (syncedRecently && options.hasMorningWearSignals)) {
    return 'absent';
  }
  return 'pending';
}
