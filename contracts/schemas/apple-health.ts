import { z } from './schema.ts';

export const AppleHealthFitnessFocus = z.enum(['general', 'endurance', 'strength', 'longevity']);
export const AppleHealthSex = z.enum(['female', 'male', 'other']);

export const AppleHealthSourcePriority = z.strictObject({
  sleep: z.array(z.string().min(1).max(60)).optional(),
  vitals: z.array(z.string().min(1).max(60)).optional(),
  steps: z.array(z.string().min(1).max(60)).optional(),
  workouts: z.array(z.string().min(1).max(60)).optional(),
});

export const AppleHealth = z.looseObject({
  connected: z.boolean(),
  enabled: z.boolean(),
  fitnessFocus: AppleHealthFitnessFocus,
  birthYear: z.number().int().nullable(),
  sex: AppleHealthSex.nullable(),
  sourcePriorityByMetric: z.looseObject({
    sleep: z.array(z.string()),
    vitals: z.array(z.string()),
    steps: z.array(z.string()),
    workouts: z.array(z.string()),
  }),
  webhook: z.looseObject({
    configured: z.boolean(),
    last4: z.string().nullable(),
    endpointTemplate: z.string(),
  }),
  sync: z.looseObject({
    lastSyncAt: z.string().nullable(),
    lastSyncSource: z.string().nullable(),
    totalSamples: z.number().int(),
    latestSleepAt: z.string().nullable(),
    latestHrvAt: z.string().nullable(),
    latestWorkoutAt: z.string().nullable(),
    detectedSources: z.array(z.string()),
  }),
});

export const AppleHealthConfigSet = z.strictObject({
  enabled: z.boolean().optional(),
  fitnessFocus: AppleHealthFitnessFocus.optional(),
  birthYear: z.number().int().min(1920).max(2020).nullable().optional(),
  sex: AppleHealthSex.nullable().optional(),
  sourcePriorityByMetric: AppleHealthSourcePriority.optional(),
});

export const AppleHealthWebhookRotated = z.looseObject({
  token: z.string(),
  endpointUrl: z.string(),
  settings: AppleHealth,
});

export const AppleHealthDisconnect = z.strictObject({
  deleteData: z.boolean().optional(),
});

export const AppleHealthSampleInput = z.looseObject({
  sampleUuid: z.string().max(160).optional(),
  hkUuid: z.string().max(160).optional(),
  type: z.string().min(1).max(120),
  sampleClass: z.enum(['quantity', 'category', 'workout']).optional(),
  startAt: z.union([z.number(), z.string()]),
  endAt: z.union([z.number(), z.string()]).optional(),
  value: z.union([z.number(), z.string()]),
  unit: z.string().max(40).optional(),
  categoryValue: z.number().int().nullable().optional(),
  workout: z
    .looseObject({
      activityType: z.number().int().optional(),
      activityName: z.string().max(80).optional(),
      durationSec: z.number().optional(),
      duration: z.number().optional(),
      totalDistanceMeters: z.number().optional(),
      totalDistance: z.number().optional(),
      totalEnergyKcal: z.number().optional(),
      totalEnergyBurned: z.number().optional(),
      avgHeartRate: z.number().optional(),
      maxHeartRate: z.number().optional(),
    })
    .nullable()
    .optional(),
  sourceBundleId: z.string().max(160).nullable().optional(),
  sourceName: z.string().max(120).nullable().optional(),
  deviceName: z.string().max(120).nullable().optional(),
  tzOffsetMinutes: z.number().int().nullable().optional(),
});

export const AppleHealthChangePage = z.strictObject({
  deviceId: z.string().min(1).max(120),
  sampleType: z.string().min(1).max(120),
  operationId: z.string().min(1).max(160),
  expectedAnchor: z.string().max(4096).nullable().optional(),
  newAnchor: z.string().max(4096).nullable().optional(),
  samples: z.array(AppleHealthSampleInput).max(800),
  deletedUuids: z.array(z.string().min(1).max(160)).max(400).optional(),
  deletedHkUuids: z.array(z.string().min(1).max(160)).max(400).optional(),
});

export const AppleHealthSyncPagesInput = z.strictObject({
  pages: z.array(AppleHealthChangePage).min(1).max(16),
});

export const AppleHealthSyncPageOutcome = z.looseObject({
  sampleType: z.string(),
  operationId: z.string(),
  status: z.enum(['committed', 'duplicate', 'conflict']),
  inserted: z.number().int(),
  updated: z.number().int(),
  deleted: z.number().int(),
  currentAnchor: z.string().nullable(),
});

export const AppleHealthSyncPagesResult = z.looseObject({
  outcomes: z.array(AppleHealthSyncPageOutcome),
  recomputedDates: z.number().int(),
  lastSyncAt: z.string(),
});

export const AppleHealthRebaseInput = z.strictObject({
  deviceId: z.string().min(1).max(120),
  sampleType: z.string().min(1).max(120),
  newAnchor: z.string().max(4096).nullable(),
});

export const AppleHealthRebaseResult = z.looseObject({
  ok: z.literal(true),
  deviceId: z.string(),
  sampleType: z.string(),
  anchor: z.string().nullable(),
});
