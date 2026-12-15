import type {
  BodyStrainSummary,
  HrvBand,
  ReadinessVerdict,
  RecoveryBreakdown,
  TrainingLoadSummary,
} from './types.ts';

const RECOVERY_WEIGHTS = {
  subjective: 0.24,
  hrv: 0.22,
  sleep: 0.18,
  rhr: 0.16,
  fatigue: 0.12,
  scheduleReg: 0.08,
  temp: 0.07,
} as const;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function circularRegularityScore(minutesList: readonly number[]): number | null {
  const valid = minutesList.filter((m) => Number.isFinite(m) && m >= 0 && m < 1440);
  if (valid.length < 3) return null;
  let sumCos = 0;
  let sumSin = 0;
  for (const m of valid) {
    const rad = (m / 1440) * 2 * Math.PI;
    sumCos += Math.cos(rad);
    sumSin += Math.sin(rad);
  }
  const r = Math.min(0.999999, Math.sqrt(sumCos ** 2 + sumSin ** 2) / valid.length);
  if (r <= 0.0001) return 0;
  const circStdHours = Math.sqrt(-2 * Math.log(r)) * (24 / (2 * Math.PI));
  return clamp((1 - circStdHours / 3) * 100, 0, 100);
}

export function computeRecovery(options: {
  subjectiveStress: number | null;
  subjectiveSoreness: number | null;
  hrvZScore: number | null;
  hrvBand: HrvBand;
  sleepScore: number | null;
  rhrValue: number | null;
  rhrMean28d: number | null;
  rhrSd28d: number | null;
  rhrDeltaBpm: number | null;
  trainingLoad: TrainingLoadSummary;
  onsetMinutes63d: readonly number[];
  wakeMinutes63d: readonly number[];
  tempDeltaC: number | null;
  bodyStrain: BodyStrainSummary;
}): RecoveryBreakdown {
  const components: RecoveryBreakdown['components'] = {};

  const subjAxes = [options.subjectiveStress, options.subjectiveSoreness].filter(
    (v): v is number => v != null && Number.isFinite(v),
  );
  if (subjAxes.length > 0) {
    const avgAxis = subjAxes.reduce((a, b) => a + b, 0) / subjAxes.length;
    components.subjective = {
      score: Math.round(clamp(((5 - avgAxis) / 4) * 100, 0, 100)),
      weight: RECOVERY_WEIGHTS.subjective,
    };
  }

  if (options.hrvZScore != null) {
    components.hrv = {
      score: Math.round(clamp(70 + options.hrvZScore * 20, 0, 100)),
      weight: RECOVERY_WEIGHTS.hrv,
    };
  }

  if (options.sleepScore != null) {
    components.sleep = {
      score: Math.round(clamp(options.sleepScore, 0, 100)),
      weight: RECOVERY_WEIGHTS.sleep,
    };
  }

  if (
    options.rhrValue != null &&
    options.rhrMean28d != null &&
    options.rhrSd28d != null &&
    options.rhrSd28d > 0
  ) {
    const z = (options.rhrValue - options.rhrMean28d) / options.rhrSd28d;
    components.rhr = {
      score: Math.round(clamp(70 - z * 20, 0, 100)),
      weight: RECOVERY_WEIGHTS.rhr,
    };
  }

  if (
    options.trainingLoad.ctl != null &&
    options.trainingLoad.ctl > 1 &&
    options.trainingLoad.tsb != null
  ) {
    const ratio = options.trainingLoad.tsb / options.trainingLoad.ctl;
    components.fatigue = {
      score: Math.round(clamp(70 + ratio * 100, 0, 100)),
      weight: RECOVERY_WEIGHTS.fatigue,
    };
  }

  const onsetReg = circularRegularityScore(options.onsetMinutes63d);
  const wakeReg = circularRegularityScore(options.wakeMinutes63d);
  const regParts = [onsetReg, wakeReg].filter((v): v is number => v != null);
  if (regParts.length > 0) {
    components.scheduleReg = {
      score: Math.round(regParts.reduce((a, b) => a + b, 0) / regParts.length),
      weight: RECOVERY_WEIGHTS.scheduleReg,
    };
  }

  if (options.tempDeltaC != null && options.tempDeltaC > 0.3) {
    components.temp = {
      score: Math.round(clamp(70 - (options.tempDeltaC - 0.3) * 120, 0, 70)),
      weight: RECOVERY_WEIGHTS.temp,
    };
  }

  const hasPrimary = Boolean(
    components.subjective || components.hrv || components.sleep || components.rhr,
  );
  if (!hasPrimary) {
    return {
      score: null,
      verdict: 'insufficient_data',
      overriddenBy: null,
      components,
    };
  }

  let weighted = 0;
  let weightSum = 0;
  for (const part of Object.values(components)) {
    weighted += part.score * part.weight;
    weightSum += part.weight;
  }
  const score = Math.round(weighted / weightSum);

  let verdict: ReadinessVerdict = 'steady';
  let overriddenBy: string | null = null;

  const hrvSuppressed = options.hrvBand === 'suppressed';
  const rhrElevated = options.rhrDeltaBpm != null && options.rhrDeltaBpm >= 3;
  const hrvRepairSpike = options.hrvBand === 'above_baseline' && rhrElevated;

  if (options.bodyStrain.level !== 'none') {
    verdict = 'easy';
    overriddenBy = `body_strain_${options.bodyStrain.level}`;
  } else if (options.trainingLoad.caution) {
    verdict = 'easy';
    overriddenBy = options.trainingLoad.cautionReasons[0] ?? 'training_load_caution';
  } else if (score < 50 || (hrvSuppressed && rhrElevated)) {
    verdict = 'easy';
  } else if (hrvRepairSpike) {
    verdict = 'steady';
    overriddenBy = 'hrv_rhr_divergence';
  } else if (score >= 75 && !hrvSuppressed && !rhrElevated) {
    verdict = 'ready';
  }

  return { score, verdict, overriddenBy, components };
}
