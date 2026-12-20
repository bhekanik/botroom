import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { AppleHealth } from '../../server/connectors/apple-health/service.ts';
import {
  dedupeCumulativeSum,
  dedupeWorkoutsBySource,
  normalizeSource,
} from '../../server/connectors/apple-health/sources.ts';
import { computeSleepScore, summarizeSleep } from '../../server/connectors/apple-health/sleep.ts';
import { computeRecovery } from '../../server/connectors/apple-health/readiness.ts';
import { suggestSession } from '../../server/connectors/apple-health/session-suggestion.ts';
import { computeTrainingState } from '../../server/connectors/apple-health/training-load.ts';
import {
  evaluateBodyStrain,
  evaluateHrvSwc,
  HK_TYPES,
} from '../../server/connectors/apple-health/vitals.ts';
import type { CanonicalHealthSample } from '../../server/connectors/apple-health/types.ts';
import { TOOL_SINKS } from '../../server/policy/tool-sinks.ts';
import { toolEffect } from '../../server/policy/effects.ts';
import { CORE_TOOLS } from '../../server/runtime/core-tools.ts';

function isoMs(iso: string): number {
  return Date.parse(iso);
}

describe('Apple Health Fitbit Air + Apple Watch deduplication', () => {
  it('normalises Fitbit Air across Fitbit, Google Health, and bridge apps', () => {
    assert.equal(normalizeSource({ sourceName: 'Fitbit' }).key, 'fitbit');
    assert.equal(
      normalizeSource({ sourceBundleId: 'com.google.health', sourceName: 'Google Health' }).key,
      'fitbit',
    );
    assert.equal(
      normalizeSource({ sourceBundleId: 'com.google.ios.fit', sourceName: 'Google Fit' }).key,
      'fitbit',
    );
    assert.equal(
      normalizeSource({ sourceName: 'Health Sync', deviceName: 'Fitbit Air' }).key,
      'fitbit',
    );
    const watch = normalizeSource({
      sourceBundleId: 'com.apple.health.watch',
      sourceName: 'Apple Watch',
      deviceName: 'Apple Watch Series 10',
    });
    assert.equal(watch.key, 'apple');
    assert.equal(watch.isWatch, true);
  });

  it('prevents double counting when wearing Fitbit Air and Apple Watch simultaneously', () => {
    const t0 = isoMs('2026-12-09T09:00:00Z');
    const samples: CanonicalHealthSample[] = [
      {
        sampleUuid: 'fitbit-15m',
        type: HK_TYPES.stepCount,
        sampleClass: 'quantity',
        startAt: t0,
        endAt: t0 + 15 * 60_000,
        value: 600,
        unit: 'count',
        sourceBundleId: 'com.google.health',
        sourceName: 'Google Health',
      },
      {
        sampleUuid: 'watch-0-5',
        type: HK_TYPES.stepCount,
        sampleClass: 'quantity',
        startAt: t0,
        endAt: t0 + 5 * 60_000,
        value: 300,
        unit: 'count',
        sourceBundleId: 'com.apple.health.watch',
        sourceName: 'Apple Watch',
        deviceName: 'Apple Watch',
      },
      {
        sampleUuid: 'watch-5-10',
        type: HK_TYPES.stepCount,
        sampleClass: 'quantity',
        startAt: t0 + 5 * 60_000,
        endAt: t0 + 10 * 60_000,
        value: 300,
        unit: 'count',
        sourceBundleId: 'com.apple.health.watch',
        sourceName: 'Apple Watch',
        deviceName: 'Apple Watch',
      },
    ];
    const total = dedupeCumulativeSum(samples, ['apple', 'garmin', 'fitbit', 'strava']);
    assert.equal(Math.round(total), 800);
  });

  it('selects one winning sleep source per night instead of blending Fitbit Air and Apple Watch', () => {
    const start = isoMs('2026-12-08T23:00:00Z');
    const samples: CanonicalHealthSample[] = [
      {
        sampleUuid: 'fb-core',
        type: HK_TYPES.sleepAnalysis,
        sampleClass: 'category',
        startAt: start,
        endAt: start + 5 * 3_600_000,
        value: 300,
        unit: 'min',
        categoryValue: 3,
        sourceBundleId: 'com.google.health',
        sourceName: 'Google Health',
      },
      {
        sampleUuid: 'fb-deep',
        type: HK_TYPES.sleepAnalysis,
        sampleClass: 'category',
        startAt: start + 5 * 3_600_000,
        endAt: start + 7 * 3_600_000,
        value: 120,
        unit: 'min',
        categoryValue: 4,
        sourceBundleId: 'com.google.health',
        sourceName: 'Google Health',
      },
      {
        sampleUuid: 'aw-core',
        type: HK_TYPES.sleepAnalysis,
        sampleClass: 'category',
        startAt: start,
        endAt: start + 7.5 * 3_600_000,
        value: 450,
        unit: 'min',
        categoryValue: 3,
        sourceBundleId: 'com.apple.health',
        sourceName: 'Apple Watch',
      },
    ];
    const summary = summarizeSleep(samples, ['fitbit', 'apple'], 'UTC');
    assert.ok(summary);
    assert.equal(summary.source, 'fitbit');
    assert.equal(summary.totalMinutes, 420);
    assert.equal(summary.deepMinutes, 120);
  });

  it('deduplicates overlapping Apple Watch and Fitbit Air workouts and upgrades generic type', () => {
    const start = isoMs('2026-12-09T07:00:00Z');
    const workouts: CanonicalHealthSample[] = [
      {
        sampleUuid: 'aw-w1',
        type: 'workout_3000',
        sampleClass: 'workout',
        startAt: start,
        endAt: start + 30 * 60_000,
        value: 30,
        unit: 'min',
        sourceBundleId: 'com.apple.health',
        sourceName: 'Apple Watch',
        workout: { activityType: 3000, durationSec: 1800 },
      },
      {
        sampleUuid: 'fb-w1',
        type: 'workout_37',
        sampleClass: 'workout',
        startAt: start + 60_000,
        endAt: start + 29 * 60_000,
        value: 28,
        unit: 'min',
        sourceBundleId: 'com.google.health',
        sourceName: 'Google Health',
        workout: { activityType: 37, activityName: 'Running', durationSec: 1680 },
      },
    ];
    const deduped = dedupeWorkoutsBySource(workouts, ['garmin', 'apple', 'fitbit', 'strava']);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0]!.sampleUuid, 'aw-w1');
    assert.equal(deduped[0]!.workout?.activityType, 37);
  });
});

describe('Apple Health scoring and safety invariants', () => {
  it('withholds readiness score when all primary overnight signals are missing', () => {
    const load = computeTrainingState({
      series: Array.from({ length: 20 }, (_, i) => ({
        localDate: `2026-11-${String(i + 1).padStart(2, '0')}`,
        loadAu: 80,
        hasWearSignal: true,
        workoutMinutes: 30,
        hardMinutes: 0,
      })),
      todayLoadAu: 0,
      todayZones: [0, 0, 0, 0, 0],
      vo2Points: [],
    });
    const recovery = computeRecovery({
      subjectiveStress: null,
      subjectiveSoreness: null,
      hrvZScore: null,
      hrvBand: 'insufficient_data',
      sleepScore: null,
      rhrValue: null,
      rhrMean28d: null,
      rhrSd28d: null,
      rhrDeltaBpm: null,
      trainingLoad: load,
      onsetMinutes63d: [],
      wakeMinutes63d: [],
      tempDeltaC: null,
      bodyStrain: { level: 'none', signals: [], consecutiveFlaggedNights: 0 },
    });
    assert.equal(recovery.score, null);
    assert.equal(recovery.verdict, 'insufficient_data');
  });

  it('prevents layoff days from being mislabelled as Peaking', () => {
    const series = [
      ...Array.from({ length: 20 }, (_, i) => ({
        localDate: `2026-11-${String(i + 1).padStart(2, '0')}`,
        loadAu: 150,
        hasWearSignal: true,
        workoutMinutes: 45,
        hardMinutes: 10,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        localDate: `2026-11-${String(i + 21).padStart(2, '0')}`,
        loadAu: 0,
        hasWearSignal: true,
        workoutMinutes: 0,
        hardMinutes: 0,
      })),
    ];
    const state = computeTrainingState({
      series,
      todayLoadAu: 0,
      todayZones: [0, 0, 0, 0, 0],
      vo2Points: [],
    });
    assert.equal(state.trailingLayoffDays, 12);
    assert.equal(state.status, 'Detraining');

    const suggestion = suggestSession({
      recovery: { score: 86, verdict: 'ready', overriddenBy: null, components: {} },
      bodyStrain: { level: 'none', signals: [], consecutiveFlaggedNights: 0 },
      trainingLoad: state,
      pillars: { eligible: false, pillars: [], topGap: null },
      fitnessFocus: 'general',
      recent7dZones: [0, 0, 0, 0, 0],
    });
    assert.equal(suggestion.type, 'easy_aerobic');
  });

  it('overrides high numeric recovery when training load is overreaching', () => {
    const series = [
      ...Array.from({ length: 30 }, (_, i) => ({
        localDate: `2026-10-${String(i + 1).padStart(2, '0')}`,
        loadAu: 50,
        hasWearSignal: true,
        workoutMinutes: 25,
        hardMinutes: 0,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        localDate: `2026-11-${String(i + 1).padStart(2, '0')}`,
        loadAu: 350,
        hasWearSignal: true,
        workoutMinutes: 90,
        hardMinutes: 25,
      })),
    ];
    const load = computeTrainingState({
      series,
      todayLoadAu: 350,
      todayZones: [10, 20, 30, 20, 10],
      vo2Points: [],
    });
    assert.equal(load.caution, true);

    const recovery = computeRecovery({
      subjectiveStress: null,
      subjectiveSoreness: null,
      hrvZScore: 1.1,
      hrvBand: 'above_baseline',
      sleepScore: 92,
      rhrValue: 50,
      rhrMean28d: 52,
      rhrSd28d: 2,
      rhrDeltaBpm: -2,
      trainingLoad: load,
      onsetMinutes63d: [],
      wakeMinutes63d: [],
      tempDeltaC: null,
      bodyStrain: { level: 'none', signals: [], consecutiveFlaggedNights: 0 },
    });
    assert.equal(recovery.verdict, 'easy');
    assert.ok(recovery.overriddenBy);

    const suggestion = suggestSession({
      recovery,
      bodyStrain: { level: 'none', signals: [], consecutiveFlaggedNights: 0 },
      trainingLoad: load,
      pillars: { eligible: false, pillars: [], topGap: null },
      fitnessFocus: 'general',
      recent7dZones: [10, 20, 30, 20, 10],
    });
    assert.equal(suggestion.type, 'recovery');
  });

  it('evaluates ln(HRV) 7d vs 60d SWC and overnight body strain accurately', () => {
    const baseline = Array.from({ length: 30 }, (_, i) => 60 + (i % 5) * 2);
    const suppressed = evaluateHrvSwc({
      todayHrvMs: 42,
      trailing7dHrvMs: [44, 43, 45, 42, 41, 43, 42],
      baseline60dHrvMs: baseline,
    });
    assert.equal(suppressed.band, 'suppressed');

    const strain = evaluateBodyStrain({
      today: { rhr: 62, respiratoryRate: 18, wristTemp: 37.2, hrv: 38, spo2: 96 },
      history28d: {
        rhr: Array.from({ length: 20 }, (_, i) => 52 + (i % 3)),
        respiratoryRate: Array.from({ length: 20 }, (_, i) => 14 + (i % 2) * 0.4),
        wristTemp: Array.from({ length: 20 }, (_, i) => 36.4 + (i % 3) * 0.1),
        hrv: baseline,
        spo2: Array.from({ length: 20 }, () => 98),
      },
      priorNightFlagged: false,
    });
    assert.equal(strain.level, 'major');
    assert.ok(strain.signals.length >= 3);
  });

  it('computes sleep score and omits missing history cleanly', () => {
    const score = computeSleepScore(
      {
        totalMinutes: 450,
        mainSessionMinutes: 420,
        timeInBedMinutes: 460,
        efficiencyPct: 91.3,
        coreMinutes: 250,
        deepMinutes: 80,
        remMinutes: 90,
        awakeMinutes: 40,
        unspecifiedMinutes: 0,
        napMinutes: 30,
        onsetMinute: 1380,
        wakeMinute: 420,
        lastAsleepEndMs: isoMs('2026-12-09T07:00:00Z'),
        source: 'fitbit',
        isManual: false,
      },
      [420],
    );
    assert.equal(score.score, 100);
    assert.equal(score.consistencyScore, null);
    assert.equal(score.omittedReasons.consistency, 'insufficient_history');
  });
});

describe('Apple Health service ingest, tombstones, briefing, and policy', () => {
  it('ingests Health Auto Export JSON idempotently and builds a fresh morning briefing', () => {
    const db = new DatabaseSync(':memory:');
    const nowMs = isoMs('2026-12-09T08:00:00Z');
    const service = new AppleHealth({
      db,
      timezone: () => 'UTC',
      webhookOrigin: () => 'https://botroom.example.com',
      now: () => nowMs,
    });

    const rotated = service.rotateWebhookToken('owner');
    assert.ok(rotated.token.startsWith('brh_'));
    assert.ok(rotated.endpointUrl.includes('/api/webhooks/apple-health/brh_'));

    const payload = Buffer.from(
      JSON.stringify({
        data: {
          metrics: [
            {
              name: 'sleep_analysis',
              units: 'hr',
              data: [
                {
                  date: '2026-12-09 07:00:00 +0000',
                  sleepStart: '2026-12-08 23:00:00 +0000',
                  sleepEnd: '2026-12-09 06:45:00 +0000',
                  inBedStart: '2026-12-08 22:45:00 +0000',
                  inBedEnd: '2026-12-09 07:00:00 +0000',
                  core: 4.5,
                  deep: 1.5,
                  rem: 1.5,
                  awake: 0.25,
                  source: 'Google Health',
                },
              ],
            },
            {
              name: 'heart_rate_variability',
              units: 'ms',
              data: [
                { date: '2026-12-09 03:00:00 +0000', qty: 64, source: 'Google Health' },
                { date: '2026-12-09 05:00:00 +0000', qty: 68, source: 'Google Health' },
              ],
            },
            {
              name: 'resting_heart_rate',
              units: 'bpm',
              data: [{ date: '2026-12-09 06:00:00 +0000', qty: 53, source: 'Google Health' }],
            },
          ],
          workouts: [
            {
              name: 'Running',
              start: '2026-12-08 17:00:00 +0000',
              end: '2026-12-08 17:40:00 +0000',
              duration: 2400,
              distance: { qty: 6.5, units: 'km' },
              activeEnergyBurned: { qty: 420, units: 'kcal' },
              source: 'Apple Watch',
            },
          ],
        },
      }),
    );

    const first = service.ingestWebhook(rotated.token, payload);
    assert.equal(first.accepted, true);
    if (first.accepted) assert.ok(first.inserted > 0);

    const replay = service.ingestWebhook(rotated.token, payload);
    assert.equal(replay.accepted, true);
    if (replay.accepted) {
      assert.equal(replay.inserted, 0);
      assert.equal(replay.updated, 0);
    }

    const packet = service.query('owner', { action: 'today' }) as Record<string, unknown>;
    const freshness = packet.dataFreshness as Record<string, unknown>;
    const sleep = packet.sleep as Record<string, unknown>;
    const readiness = packet.readiness as Record<string, unknown>;
    const exercise = packet.recommendedExercise as Record<string, unknown>;
    assert.equal(freshness.status, 'fresh');
    assert.equal(freshness.nightStatus, 'landed');
    assert.equal(sleep.source, 'fitbit');
    assert.equal(sleep.totalHours, 7.5);
    assert.ok(typeof readiness.score === 'number');
    assert.ok(typeof exercise.type === 'string');

    const isolated = service.query('account:other', { action: 'today' }) as Record<string, unknown>;
    assert.equal(isolated.connected, false);

    service.configure('owner', { enabled: false });
    assert.equal(service.ingestWebhook(rotated.token, payload).accepted, false);
    assert.equal(service.view('owner').enabled, false);
    service.disconnect('owner', false);
    service.configure('owner', { enabled: true });
    assert.equal(service.ingestWebhook(rotated.token, payload).accepted, false);
    db.close();
  });

  it('Apple Health rejects late uploads after either disconnect option until the owner reconnects', () => {
    const db = new DatabaseSync(':memory:');
    try {
      const now = isoMs('2026-12-09T08:00:00Z');
      const service = new AppleHealth({
        db,
        timezone: () => 'UTC',
        now: () => now,
      });
      const sync = (operationId: string) =>
        service.ingestChangePages('owner', {
          pages: [
            {
              deviceId: 'iphone-1',
              sampleType: HK_TYPES.restingHeartRate,
              operationId,
              expectedAnchor: null,
              newAnchor: null,
              deletedUuids: [],
              samples: [
                {
                  sampleUuid: operationId,
                  type: HK_TYPES.restingHeartRate,
                  sampleClass: 'quantity',
                  startAt: now - 120000,
                  endAt: now - 60000,
                  value: 55,
                  unit: 'bpm',
                  sourceName: 'Apple Watch',
                },
              ],
            },
          ],
        });
      assert.equal(service.configure('owner', { fitnessFocus: 'strength' }).enabled, false);
      assert.throws(() => sync('before'), /Connect Apple Health/);
      for (const erase of [false, true]) {
        service.configure('owner', { enabled: true });
        assert.equal(service.configure('owner', { fitnessFocus: 'general' }).enabled, true);
        assert.equal(sync('allowed-' + erase).outcomes[0]?.inserted, 1);
        service.disconnect('owner', erase);
        assert.equal(service.configure('owner', { fitnessFocus: 'endurance' }).enabled, false);
        assert.throws(() => sync('late-' + erase), /Connect Apple Health/);
        const view = service.view('owner');
        assert.equal(view.enabled, false);
        assert.equal(view.sync.totalSamples, erase ? 0 : 1);
      }
    } finally {
      db.close();
    }
  });

  it('commits atomic iOS sync pages, handles anchor conflict, and honours deletion tombstones', () => {
    const db = new DatabaseSync(':memory:');
    const nowMs = isoMs('2026-12-09T08:00:00Z');
    const service = new AppleHealth({ db, timezone: () => 'UTC', now: () => nowMs });

    service.configure('owner', { enabled: true });
    const first = service.ingestChangePages('owner', {
      pages: [
        {
          deviceId: 'iphone-1',
          sampleType: HK_TYPES.restingHeartRate,
          operationId: 'op-1',
          expectedAnchor: null,
          newAnchor: 'anc-1',
          samples: [
            {
              sampleUuid: 'hk-rhr-1',
              type: HK_TYPES.restingHeartRate,
              sampleClass: 'quantity',
              startAt: isoMs('2026-12-09T06:00:00Z'),
              endAt: isoMs('2026-12-09T06:01:00Z'),
              value: 54,
              unit: 'bpm',
              sourceBundleId: 'com.apple.health',
              sourceName: 'Apple Watch',
            },
          ],
          deletedUuids: [],
        },
      ],
    });
    assert.equal(first.outcomes[0]!.status, 'committed');
    assert.equal(first.outcomes[0]!.inserted, 1);

    const conflict = service.ingestChangePages('owner', {
      pages: [
        {
          deviceId: 'iphone-1',
          sampleType: HK_TYPES.restingHeartRate,
          operationId: 'op-2',
          expectedAnchor: 'wrong-anchor',
          newAnchor: 'anc-2',
          samples: [],
          deletedUuids: [],
        },
      ],
    });
    assert.equal(conflict.outcomes[0]!.status, 'conflict');
    assert.equal(conflict.outcomes[0]!.currentAnchor, 'anc-1');

    const del = service.ingestChangePages('owner', {
      pages: [
        {
          deviceId: 'iphone-1',
          sampleType: HK_TYPES.restingHeartRate,
          operationId: 'op-3',
          expectedAnchor: 'anc-1',
          newAnchor: 'anc-2',
          samples: [],
          deletedUuids: ['hk-rhr-1'],
        },
      ],
    });
    assert.equal(del.outcomes[0]!.deleted, 1);

    const resurrect = service.ingestChangePages('owner', {
      pages: [
        {
          deviceId: 'iphone-1',
          sampleType: HK_TYPES.restingHeartRate,
          operationId: 'op-4',
          expectedAnchor: 'anc-2',
          newAnchor: 'anc-3',
          samples: [
            {
              sampleUuid: 'hk-rhr-1',
              type: HK_TYPES.restingHeartRate,
              sampleClass: 'quantity',
              startAt: isoMs('2026-12-09T06:00:00Z'),
              endAt: isoMs('2026-12-09T06:01:00Z'),
              value: 54,
              unit: 'bpm',
            },
          ],
          deletedUuids: [],
        },
      ],
    });
    assert.equal(resurrect.outcomes[0]!.inserted, 0);
  });

  it('registers apple_health in CORE_TOOLS, TOOL_SINKS, and effects for cardless scheduled briefings', () => {
    assert.equal(CORE_TOOLS.has('apple_health'), true);
    assert.equal(TOOL_SINKS.apple_health?.sink, 'local_read');
    assert.equal(TOOL_SINKS.apple_health?.dataClass, 'private');
    assert.equal(toolEffect('apple_health', { action: 'today' }).action, 'inspect');
    assert.equal(toolEffect('apple_health_checkin', { soreness: 3 }).action, 'memory');
  });
});
