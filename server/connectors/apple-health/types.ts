export type HealthSampleClass = 'quantity' | 'category' | 'workout';

export type FitnessFocus = 'general' | 'endurance' | 'strength' | 'longevity';

export type BiologicalSex = 'female' | 'male' | 'other';

export type MetricGroup = 'sleep' | 'vitals' | 'steps' | 'workouts';

export type WorkoutPayload = {
  activityType: number;
  activityName?: string;
  durationSec: number;
  totalDistanceMeters?: number;
  totalEnergyKcal?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
};

export type CanonicalHealthSample = {
  sampleUuid: string;
  type: string;
  sampleClass: HealthSampleClass;
  startAt: number;
  endAt: number;
  value: number;
  unit: string;
  categoryValue?: number | null;
  workout?: WorkoutPayload | null;
  sourceBundleId?: string | null;
  sourceName?: string | null;
  deviceName?: string | null;
  tzOffsetMinutes?: number | null;
};

export type SyncChangePageInput = {
  deviceId: string;
  sampleType: string;
  operationId: string;
  expectedAnchor?: string | null;
  newAnchor?: string | null;
  samples: CanonicalHealthSample[];
  deletedUuids?: string[];
};

export type SyncPageOutcome = {
  sampleType: string;
  operationId: string;
  status: 'committed' | 'duplicate' | 'conflict';
  inserted: number;
  updated: number;
  deleted: number;
  currentAnchor: string | null;
};

export type AppleHealthConfig = {
  enabled: boolean;
  fitnessFocus: FitnessFocus;
  birthYear: number | null;
  sex: BiologicalSex | null;
  sourcePriorityByMetric: Partial<Record<MetricGroup, string[]>>;
};

export type SleepStagesSummary = {
  totalMinutes: number;
  mainSessionMinutes: number;
  timeInBedMinutes: number | null;
  efficiencyPct: number | null;
  coreMinutes: number;
  deepMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
  unspecifiedMinutes: number;
  napMinutes: number;
  onsetMinute: number | null;
  wakeMinute: number | null;
  lastAsleepEndMs: number | null;
  source: string | null;
  isManual: boolean;
};

export type SleepScoreBreakdown = {
  score: number | null;
  durationScore: number | null;
  efficiencyScore: number | null;
  consistencyScore: number | null;
  omittedReasons: Record<string, string>;
};

export type NightStatus = 'landed' | 'pending' | 'absent';

export type HrvMetricKind = 'rmssd' | 'sdnn';

export type HrvBand = 'above_baseline' | 'normal' | 'suppressed' | 'insufficient_data';

export type BodyStrainLevel = 'none' | 'minor' | 'major';

export type BodyStrainSignal = {
  metric: 'rhr' | 'respiratoryRate' | 'wristTemp' | 'hrv' | 'spo2';
  value: number;
  median: number;
  mad: number;
  robustZ: number;
};

export type BodyStrainSummary = {
  level: BodyStrainLevel;
  signals: BodyStrainSignal[];
  consecutiveFlaggedNights: number;
};

export type TrainingStatusLabel =
  | 'Overreaching'
  | 'Productive'
  | 'Peaking'
  | 'Detraining'
  | 'Unproductive'
  | 'Maintaining';

export type TrainingLoadSummary = {
  dailyLoadAu: number;
  zoneMinutes: [number, number, number, number, number];
  ctl: number | null;
  atl: number | null;
  tsb: number | null;
  acwr: number | null;
  status: TrainingStatusLabel | null;
  trailingLayoffDays: number;
  daysSinceWorkout: number | null;
  daysSinceHard: number | null;
  monotony: number | null;
  strain: number | null;
  uncertain: boolean;
  limited: boolean;
  caution: boolean;
  cautionReasons: string[];
  vo2Max: number | null;
  vo2Trend: 'rising' | 'flat' | 'falling' | null;
};

export type FitnessPillarKey = 'endurance' | 'strength' | 'mobility' | 'balance';

export type FitnessPillarStatus = {
  pillar: FitnessPillarKey;
  weeklyActual: number;
  weeklyTarget: number;
  unit: 'minutes' | 'sessions';
  coverage: number;
  daysSince: number | null;
  neglected: boolean;
};

export type FitnessPillarsSummary = {
  eligible: boolean;
  reason?: string;
  pillars: FitnessPillarStatus[];
  topGap: FitnessPillarKey | null;
};

export type SessionType =
  | 'rest'
  | 'recovery'
  | 'easy_aerobic'
  | 'endurance'
  | 'tempo'
  | 'intervals'
  | 'long'
  | 'strength'
  | 'mobility';

export type ReadinessVerdict = 'ready' | 'steady' | 'easy' | 'insufficient_data';

export type SuggestedSession = {
  type: SessionType;
  intensityClass: 'rest' | 'recovery' | 'easy' | 'moderate' | 'hard';
  intensityLabel: string;
  durationMinLow: number;
  durationMinHigh: number;
  rationale: string;
  zones: [number, number, number, number, number];
  dataRamping: boolean;
  pillarGap: FitnessPillarKey | null;
  cautions: string[];
};

export type RecoveryBreakdown = {
  score: number | null;
  verdict: ReadinessVerdict;
  overriddenBy: string | null;
  components: Partial<
    Record<
      'subjective' | 'hrv' | 'sleep' | 'rhr' | 'fatigue' | 'scheduleReg' | 'temp',
      { score: number; weight: number }
    >
  >;
};

export type DailyFeatureRow = {
  localDate: string;
  timezone: string;
  computedAt: number;
  sleep: SleepStagesSummary | null;
  sleepScore: SleepScoreBreakdown;
  nightStatus: NightStatus;
  sleepEnded: boolean;
  hrvAvg: number | null;
  hrvMetric: HrvMetricKind | null;
  hrvSampleCount: number;
  hrv7dLnMean: number | null;
  hrv60dLnMean: number | null;
  hrv60dLnSd: number | null;
  hrvSwcDelta: number | null;
  hrvBand: HrvBand;
  rhrAvg: number | null;
  rhr28dMean: number | null;
  rhrDeltaBpm: number | null;
  respiratoryRate: number | null;
  oxygenSaturationPct: number | null;
  sleepingTempAvg: number | null;
  tempDeltaC: number | null;
  vitalsSources: Record<string, string>;
  bodyStrain: BodyStrainSummary;
  steps: number;
  activeEnergyKcal: number;
  basalEnergyKcal: number;
  distanceMeters: number;
  exerciseMinutes: number;
  workoutMinutes: number;
  workoutCount: number;
  workoutTypes: string[];
  bodyMassKg: number | null;
  trainingLoad: TrainingLoadSummary;
  recovery: RecoveryBreakdown;
  suggestedSession: SuggestedSession;
  readinessPlateau: { active: boolean; drivers: string[] };
  underStimulation: { active: boolean; z2to5Minutes7d: number };
  checkin: {
    stress: number | null;
    soreness: number | null;
    energy: number | null;
    mood: number | null;
    notes: string | null;
  } | null;
};

export type BaselineRecord = {
  metric: string;
  windowDays: number;
  mean: number;
  stdDev: number;
  median: number;
  mad: number;
  sampleCount: number;
  dominantSource: string | null;
  updatedAt: number;
};

export type HealthCheckinInput = {
  localDate?: string;
  stress?: number;
  soreness?: number;
  energy?: number;
  mood?: number;
  workoutStartAt?: number;
  workoutRpe?: number;
  notes?: string;
};

export type FreshnessStatus = 'fresh' | 'stale' | 'missing';

export type ConfidenceTier = 'high' | 'medium' | 'low';

export type MorningBriefingPacket = {
  localDate: string;
  timezone: string;
  dataFreshness: {
    status: FreshnessStatus;
    lastSyncAt: string | null;
    lastSyncAgeHours: number | null;
    nightStatus: NightStatus;
    sleepEnded: boolean;
  };
  sleep: {
    totalHours: number | null;
    score: number | null;
    efficiencyPct: number | null;
    deepMinutes: number | null;
    remMinutes: number | null;
    coreMinutes: number | null;
    awakeMinutes: number | null;
    napMinutes: number | null;
    source: string | null;
  };
  readiness: {
    score: number | null;
    verdict: ReadinessVerdict;
    overriddenBy: string | null;
    hrv: {
      valueMs: number | null;
      metric: HrvMetricKind | null;
      band: HrvBand;
      sampleCount: number;
      baseline60dMs: number | null;
    };
    rhr: {
      valueBpm: number | null;
      deltaVs28dBpm: number | null;
    };
    wristTempDeltaC: number | null;
    respiratoryRate: number | null;
    bodyStrainLevel: BodyStrainLevel;
    bodyStrainSignals: string[];
  };
  training: {
    yesterdayLoadAu: number;
    todayLoadAu: number;
    status: TrainingStatusLabel | null;
    caution: boolean;
    cautionReasons: string[];
    daysSinceWorkout: number | null;
    trailingLayoffDays: number;
    uncertain: boolean;
    vo2Trend: 'rising' | 'flat' | 'falling' | null;
    topPillarGap: FitnessPillarKey | null;
  };
  recommendedExercise: SuggestedSession;
  proactiveSignals: {
    readinessPlateau: { active: boolean; drivers: string[] };
    underStimulation: { active: boolean; z2to5Minutes7d: number };
  };
  confidence: {
    score: number;
    tier: ConfidenceTier;
    penalties: string[];
  };
  safetyFlags: string[];
};
