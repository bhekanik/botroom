import type {
  BodyStrainSummary,
  FitnessFocus,
  FitnessPillarKey,
  FitnessPillarsSummary,
  FitnessPillarStatus,
  RecoveryBreakdown,
  SessionType,
  SuggestedSession,
  TrainingLoadSummary,
} from './types.ts';

const ENDURANCE_TYPES = new Set([
  'Running',
  'Cycling',
  'Swimming',
  'Rowing',
  'Elliptical',
  'Hiking',
  'Walking',
  'Stair Climbing',
  'High Intensity Interval Training',
  'Pickleball',
]);
const STRENGTH_TYPES = new Set(['Traditional Strength', 'Functional Strength', 'Core Training']);
const MOBILITY_TYPES = new Set(['Yoga', 'Pilates', 'Cooldown', 'Barre']);
const BALANCE_TYPES = new Set(['Tai Chi', 'Yoga', 'Barre', 'Pilates']);

export function computeFitnessPillars(options: {
  days28d: readonly {
    localDate: string;
    workoutTypes: readonly string[];
    workoutMinutes: number;
    exerciseMinutes: number;
    hasWearSignal: boolean;
  }[];
  fitnessFocus: FitnessFocus;
  age: number | null;
}): FitnessPillarsSummary {
  const activeDays = options.days28d.filter((d) => d.hasWearSignal).length;
  if (options.days28d.length < 14 || activeDays < 8) {
    return {
      eligible: false,
      reason: 'insufficient_28d_history',
      pillars: [],
      topGap: null,
    };
  }

  const weeks = Math.max(2, options.days28d.length / 7);
  let enduranceMinutes = 0;
  let strengthSessions = 0;
  let mobilitySessions = 0;
  let balanceSessions = 0;
  let lastEndurance: number | null = null;
  let lastStrength: number | null = null;
  let lastMobility: number | null = null;
  let lastBalance: number | null = null;

  for (let i = 0; i < options.days28d.length; i += 1) {
    const d = options.days28d[i]!;
    const daysAgo = options.days28d.length - 1 - i;
    const hasEndurance = d.workoutTypes.some((t) => ENDURANCE_TYPES.has(t));
    const hasStrength = d.workoutTypes.some((t) => STRENGTH_TYPES.has(t));
    const hasMobility = d.workoutTypes.some((t) => MOBILITY_TYPES.has(t));
    const hasBalance = d.workoutTypes.some((t) => BALANCE_TYPES.has(t));

    if (hasEndurance && d.workoutMinutes >= 10) {
      enduranceMinutes += d.workoutMinutes;
      lastEndurance = daysAgo;
    } else if (d.workoutMinutes === 0 && d.exerciseMinutes >= 15) {
      enduranceMinutes += d.exerciseMinutes;
      lastEndurance = daysAgo;
    }
    if (hasStrength && d.workoutMinutes >= 10) {
      strengthSessions += 1;
      lastStrength = daysAgo;
    }
    if (hasMobility && d.workoutMinutes >= 10) {
      mobilitySessions += 1;
      lastMobility = daysAgo;
    }
    if (hasBalance && d.workoutMinutes >= 10) {
      balanceSessions += 1;
      lastBalance = daysAgo;
    }
  }

  const includeBalance =
    (options.age != null && options.age >= 50) || options.fitnessFocus === 'longevity';
  const make = (
    pillar: FitnessPillarKey,
    actualTotal: number,
    weeklyTarget: number,
    unit: 'minutes' | 'sessions',
    daysSince: number | null,
  ): FitnessPillarStatus => {
    const weeklyActual = Math.round((actualTotal / weeks) * 10) / 10;
    const coverage = Math.round(Math.min(2, weeklyActual / weeklyTarget) * 100) / 100;
    const neglected = coverage < 0.5 || daysSince == null || daysSince >= 14;
    return { pillar, weeklyActual, weeklyTarget, unit, coverage, daysSince, neglected };
  };

  const pillars: FitnessPillarStatus[] = [
    make('endurance', enduranceMinutes, 150, 'minutes', lastEndurance),
    make('strength', strengthSessions, 2, 'sessions', lastStrength),
    make('mobility', mobilitySessions, 2, 'sessions', lastMobility),
  ];
  if (includeBalance) {
    pillars.push(make('balance', balanceSessions, 3, 'sessions', lastBalance));
  }

  const priority: FitnessPillarKey[] = ['strength', 'endurance', 'balance', 'mobility'];
  const topGap =
    priority.find((key) => pillars.some((p) => p.pillar === key && p.neglected)) ?? null;

  return { eligible: true, pillars, topGap };
}

function buildSession(
  type: SessionType,
  intensityClass: SuggestedSession['intensityClass'],
  intensityLabel: string,
  durationMinLow: number,
  durationMinHigh: number,
  zones: [number, number, number, number, number],
  rationale: string,
  extra?: Partial<Pick<SuggestedSession, 'dataRamping' | 'pillarGap' | 'cautions'>>,
): SuggestedSession {
  return {
    type,
    intensityClass,
    intensityLabel,
    durationMinLow,
    durationMinHigh,
    rationale,
    zones,
    dataRamping: extra?.dataRamping ?? false,
    pillarGap: extra?.pillarGap ?? null,
    cautions: extra?.cautions ?? [],
  };
}

export function suggestSession(options: {
  recovery: RecoveryBreakdown;
  bodyStrain: BodyStrainSummary;
  trainingLoad: TrainingLoadSummary;
  pillars: FitnessPillarsSummary;
  fitnessFocus: FitnessFocus;
  recent7dZones: [number, number, number, number, number];
}): SuggestedSession {
  const { recovery, bodyStrain, trainingLoad, pillars, fitnessFocus, recent7dZones } = options;
  const cautions: string[] = [...trainingLoad.cautionReasons];
  if (bodyStrain.level !== 'none') cautions.push(`body_strain_${bodyStrain.level}`);
  if (trainingLoad.trailingLayoffDays >= 10) cautions.push('returning_from_layoff');

  const total7dZoneMin = recent7dZones.reduce((a, b) => a + b, 0);
  const easy7dMin = recent7dZones[0] + recent7dZones[1];
  const mostlyEasy = total7dZoneMin <= 0 || easy7dMin / total7dZoneMin >= 0.65;

  if (bodyStrain.level === 'major') {
    return buildSession(
      'rest',
      'rest',
      'Full rest',
      0,
      0,
      [1, 0, 0, 0, 0],
      'Multiple overnight vitals are outside your normal range. Rest today and focus on sleep and hydration.',
      { cautions },
    );
  }
  if (bodyStrain.level === 'minor') {
    return buildSession(
      'recovery',
      'recovery',
      'Very easy recovery',
      15,
      25,
      [0.9, 0.1, 0, 0, 0],
      'Overnight vitals show mild physiological strain. Keep movement short and gentle.',
      { cautions },
    );
  }
  if (recovery.verdict === 'easy') {
    return buildSession(
      'recovery',
      'recovery',
      'Easy recovery',
      15,
      30,
      [0.85, 0.15, 0, 0, 0],
      'Readiness is low today. A gentle walk, mobility session, or full rest supports recovery better than hard work.',
      { cautions },
    );
  }
  if (trainingLoad.daysSinceWorkout != null && trainingLoad.daysSinceWorkout >= 21) {
    return buildSession(
      'recovery',
      'recovery',
      'Gentle re-entry',
      15,
      25,
      [0.8, 0.2, 0, 0, 0],
      'It has been three weeks or more since your last logged workout. Ease back in with a light movement session.',
      { cautions },
    );
  }
  if (trainingLoad.trailingLayoffDays >= 10) {
    return buildSession(
      'easy_aerobic',
      'easy',
      'Easy re-entry aerobic',
      20,
      35,
      [0.3, 0.7, 0, 0, 0],
      'You are returning from a break in training. Start with steady, conversational aerobic work before pushing intensity.',
      { cautions },
    );
  }
  if (trainingLoad.status == null || trainingLoad.ctl == null) {
    return buildSession(
      'easy_aerobic',
      'easy',
      'Easy aerobic',
      25,
      40,
      [0.25, 0.75, 0, 0, 0],
      'Training history is still building up. Keep today conversational while baselines stabilise.',
      { dataRamping: true, cautions },
    );
  }
  if (trainingLoad.caution || trainingLoad.status === 'Overreaching') {
    return buildSession(
      'recovery',
      'recovery',
      'Active recovery',
      15,
      30,
      [0.85, 0.15, 0, 0, 0],
      'Recent training load jumped faster than your chronic base. Back off today so fitness absorbs cleanly.',
      { cautions },
    );
  }
  if (pillars.eligible && pillars.topGap) {
    if (pillars.topGap === 'strength') {
      return buildSession(
        'strength',
        'moderate',
        'Strength session',
        25,
        40,
        [0.4, 0.4, 0.2, 0, 0],
        'Your recent weeks are light on strength work. A focused full-body resistance session balances your base.',
        { pillarGap: 'strength', cautions },
      );
    }
    if (pillars.topGap === 'endurance') {
      return buildSession(
        'easy_aerobic',
        'easy',
        'Easy aerobic base',
        25,
        35,
        [0.2, 0.8, 0, 0, 0],
        'Weekly aerobic minutes are below baseline. Steady Zone 2 cardio builds endurance without heavy fatigue.',
        { pillarGap: 'endurance', cautions },
      );
    }
    return buildSession(
      'mobility',
      'recovery',
      'Mobility and balance',
      20,
      30,
      [0.9, 0.1, 0, 0, 0],
      `Recent weeks missed ${pillars.topGap} work. A dedicated session protects joint range and movement quality.`,
      { pillarGap: pillars.topGap, cautions },
    );
  }
  if (fitnessFocus === 'strength') {
    return buildSession(
      'strength',
      'moderate',
      'Strength training',
      30,
      45,
      [0.35, 0.45, 0.2, 0, 0],
      'Recovery and load support a productive strength session today.',
      { cautions },
    );
  }
  if (trainingLoad.ctl < 30) {
    return buildSession(
      recovery.verdict === 'ready' && mostlyEasy ? 'endurance' : 'easy_aerobic',
      'easy',
      'Steady aerobic base',
      30,
      45,
      [0.2, 0.8, 0, 0, 0],
      'Your chronic training base is still modest. Steady aerobic work builds capacity more safely than high-intensity intervals.',
      { cautions },
    );
  }
  if (trainingLoad.status === 'Detraining') {
    return buildSession(
      'endurance',
      'easy',
      'Steady endurance rebuild',
      30,
      50,
      [0.2, 0.75, 0.05, 0, 0],
      'Recent volume has drifted down. A steady aerobic session restarts upward momentum without overload.',
      { cautions },
    );
  }

  const qualityReady =
    trainingLoad.ctl >= 30 &&
    recovery.verdict === 'ready' &&
    (trainingLoad.status === 'Productive' || trainingLoad.status === 'Peaking') &&
    (trainingLoad.acwr ?? 0) < 1.5 &&
    (trainingLoad.tsb ?? 0) / trainingLoad.ctl >= -0.3 &&
    (trainingLoad.daysSinceHard == null || trainingLoad.daysSinceHard >= 2);

  if (qualityReady) {
    const veryFresh =
      trainingLoad.status === 'Peaking' || (trainingLoad.tsb ?? 0) / trainingLoad.ctl > 0.1;
    if (mostlyEasy && !veryFresh) {
      return buildSession(
        'intervals',
        'hard',
        'Quality intervals',
        30,
        45,
        [0.3, 0.2, 0.1, 0.25, 0.15],
        'Readiness is high and recent work was mostly easy. You have room for structured high-intensity intervals today.',
        { cautions },
      );
    }
    if (veryFresh) {
      return buildSession(
        'long',
        'moderate',
        'Long aerobic session',
        55,
        85,
        [0.15, 0.8, 0.05, 0, 0],
        'Form and recovery are both fresh. Today fits a longer steady aerobic session.',
        { cautions },
      );
    }
    return buildSession(
      'tempo',
      'hard',
      'Tempo / threshold',
      30,
      45,
      [0.15, 0.25, 0.5, 0.1, 0],
      'Recovery is strong and load is balanced. A controlled tempo effort fits well today.',
      { cautions },
    );
  }

  if (!mostlyEasy) {
    return buildSession(
      'easy_aerobic',
      'easy',
      'Easy Zone 2 volume',
      30,
      45,
      [0.2, 0.8, 0, 0, 0],
      'Recent sessions leaned intense. Banking easy conversational volume keeps training polarised.',
      { cautions },
    );
  }

  return buildSession(
    recovery.verdict === 'ready' ? 'endurance' : 'easy_aerobic',
    'easy',
    'Steady aerobic',
    30,
    50,
    [0.2, 0.8, 0, 0, 0],
    'Keep today steady and aerobic to build consistency without accumulating excess fatigue.',
    { cautions },
  );
}

export function detectReadinessPlateau(options: {
  last5d: readonly {
    recoveryScore: number | null;
    sleepScore: number | null;
    scheduleRegScore: number | null;
    loadAu: number;
  }[];
  ctl: number | null;
}): { active: boolean; drivers: string[] } {
  const scored = options.last5d.filter((d) => d.recoveryScore != null);
  if (scored.length < 4 || options.ctl == null || options.ctl <= 0) {
    return { active: false, drivers: [] };
  }
  const latest = scored[scored.length - 1]!.recoveryScore!;
  if (latest > 60) return { active: false, drivers: [] };
  const recentAvgLoad =
    options.last5d.reduce((acc, d) => acc + d.loadAu, 0) / Math.max(1, options.last5d.length);
  if (recentAvgLoad > 0.9 * options.ctl) return { active: false, drivers: [] };
  const slope = (latest - scored[0]!.recoveryScore!) / Math.max(1, scored.length - 1);
  if (slope > 1) return { active: false, drivers: [] };

  const drivers: string[] = [];
  const lowSleep = options.last5d.filter((d) => d.sleepScore != null && d.sleepScore < 75).length;
  if (lowSleep >= 3) drivers.push('sleep_duration_or_quality');
  const lowReg = options.last5d.filter(
    (d) => d.scheduleRegScore != null && d.scheduleRegScore < 70,
  ).length;
  if (lowReg >= 3) drivers.push('sleep_schedule_irregularity');
  drivers.push('load_already_eased');
  return { active: true, drivers };
}

export function detectUnderStimulation(options: {
  recovery: RecoveryBreakdown;
  bodyStrain: BodyStrainSummary;
  trainingLoad: TrainingLoadSummary;
  recent7dZones: [number, number, number, number, number];
  daysWithWear7d: number;
}): { active: boolean; z2to5Minutes7d: number } {
  const z2to5 =
    options.recent7dZones[1] +
    options.recent7dZones[2] +
    options.recent7dZones[3] +
    options.recent7dZones[4];
  const active =
    options.daysWithWear7d >= 4 &&
    options.bodyStrain.level === 'none' &&
    options.recovery.verdict === 'ready' &&
    (options.recovery.score ?? 0) > 60 &&
    (options.trainingLoad.acwr ?? 0) < 1.3 &&
    (options.trainingLoad.ctl == null ||
      options.trainingLoad.ctl <= 0 ||
      (options.trainingLoad.tsb ?? 0) / options.trainingLoad.ctl >= -0.15) &&
    z2to5 <= 30;
  return { active, z2to5Minutes7d: Math.round(z2to5) };
}
