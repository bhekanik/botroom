import type {
  ConfidenceTier,
  DailyFeatureRow,
  FreshnessStatus,
  MorningBriefingPacket,
} from './types.ts';

export function buildMorningBriefingPacket(options: {
  today: DailyFeatureRow;
  yesterday: DailyFeatureRow | null;
  lastSyncAt: number | null;
  nowMs: number;
}): MorningBriefingPacket {
  const { today, yesterday, lastSyncAt, nowMs } = options;
  const ageHours =
    lastSyncAt != null ? Math.round(((nowMs - lastSyncAt) / 3_600_000) * 10) / 10 : null;
  let freshness: FreshnessStatus = 'missing';
  if (lastSyncAt != null && ageHours != null) {
    freshness = ageHours <= 18 && today.nightStatus === 'landed' ? 'fresh' : 'stale';
  }

  const penalties: string[] = [];
  let confidenceScore = 1;
  if (today.nightStatus !== 'landed') {
    confidenceScore -= 0.4;
    penalties.push(`sleep_${today.nightStatus}`);
  }
  if (today.hrvAvg == null) {
    confidenceScore -= 0.2;
    penalties.push('missing_overnight_hrv');
  } else {
    if (today.hrvMetric === 'sdnn') {
      confidenceScore -= 0.1;
      penalties.push('sdnn_fallback_instead_of_rmssd');
    }
    if (today.hrvSampleCount < 3) {
      confidenceScore -= 0.1;
      penalties.push(`low_hrv_sample_count_${today.hrvSampleCount}`);
    }
  }
  if (today.trainingLoad.limited) {
    confidenceScore -= 0.15;
    penalties.push('limited_chronic_training_history');
  }
  if (today.trainingLoad.uncertain) {
    confidenceScore -= 0.15;
    penalties.push('missing_wear_days_load_uncertain');
  }
  confidenceScore = Math.max(0.1, Math.round(confidenceScore * 100) / 100);
  const tier: ConfidenceTier =
    confidenceScore >= 0.75 ? 'high' : confidenceScore >= 0.45 ? 'medium' : 'low';

  const safetyFlags: string[] = [];
  if (today.bodyStrain.level !== 'none') {
    safetyFlags.push(`overnight_body_strain_${today.bodyStrain.level}`);
  }
  if (today.trainingLoad.caution) {
    safetyFlags.push(...today.trainingLoad.cautionReasons);
  }
  if (today.trainingLoad.trailingLayoffDays >= 10) {
    safetyFlags.push('layoff_reentry_guard');
  }
  if (today.nightStatus === 'pending') {
    safetyFlags.push('overnight_data_pending_sync');
  }

  return {
    localDate: today.localDate,
    timezone: today.timezone,
    dataFreshness: {
      status: freshness,
      lastSyncAt: lastSyncAt != null ? new Date(lastSyncAt).toISOString() : null,
      lastSyncAgeHours: ageHours,
      nightStatus: today.nightStatus,
      sleepEnded: today.sleepEnded,
    },
    sleep: {
      totalHours:
        today.sleep != null ? Math.round((today.sleep.totalMinutes / 60) * 100) / 100 : null,
      score: today.sleepScore.score,
      efficiencyPct: today.sleep?.efficiencyPct ?? null,
      deepMinutes: today.sleep?.deepMinutes ?? null,
      remMinutes: today.sleep?.remMinutes ?? null,
      coreMinutes: today.sleep?.coreMinutes ?? null,
      awakeMinutes: today.sleep?.awakeMinutes ?? null,
      napMinutes: today.sleep?.napMinutes ?? null,
      source: today.sleep?.source ?? null,
    },
    readiness: {
      score: today.recovery.score,
      verdict: today.recovery.verdict,
      overriddenBy: today.recovery.overriddenBy,
      hrv: {
        valueMs: today.hrvAvg,
        metric: today.hrvMetric,
        band: today.hrvBand,
        sampleCount: today.hrvSampleCount,
        baseline60dMs:
          today.hrv60dLnMean != null ? Math.round(Math.exp(today.hrv60dLnMean) * 10) / 10 : null,
      },
      rhr: {
        valueBpm: today.rhrAvg,
        deltaVs28dBpm: today.rhrDeltaBpm,
      },
      wristTempDeltaC: today.tempDeltaC,
      respiratoryRate: today.respiratoryRate,
      bodyStrainLevel: today.bodyStrain.level,
      bodyStrainSignals: today.bodyStrain.signals.map(
        (s) => `${s.metric} (${s.value} vs median ${s.median})`,
      ),
    },
    training: {
      yesterdayLoadAu: yesterday?.trainingLoad.dailyLoadAu ?? 0,
      todayLoadAu: today.trainingLoad.dailyLoadAu,
      status: today.trainingLoad.status,
      caution: today.trainingLoad.caution,
      cautionReasons: today.trainingLoad.cautionReasons,
      daysSinceWorkout: today.trainingLoad.daysSinceWorkout,
      trailingLayoffDays: today.trainingLoad.trailingLayoffDays,
      uncertain: today.trainingLoad.uncertain,
      vo2Trend: today.trainingLoad.vo2Trend,
      topPillarGap: today.suggestedSession.pillarGap,
    },
    recommendedExercise: today.suggestedSession,
    proactiveSignals: {
      readinessPlateau: today.readinessPlateau,
      underStimulation: today.underStimulation,
    },
    confidence: {
      score: confidenceScore,
      tier,
      penalties,
    },
    safetyFlags,
  };
}
