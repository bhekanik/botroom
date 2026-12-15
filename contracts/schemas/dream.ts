import { z } from './schema.ts';
import type * as Output from '../generated/api-types.generated.ts';

const RequestId = z.string().min(1).max(160);
const Time = z.string().min(1);

const DreamReport = z.looseObject({
  covered: z.array(
    z.looseObject({ chatId: z.string(), entryId: z.union([z.string(), z.number()]) }),
  ),
  skipped: z.array(z.looseObject({ chatId: z.string(), reason: z.string() })),
  notes: z.array(z.looseObject({ id: z.string(), title: z.string(), status: z.string() })),
  resolved: z.array(z.unknown()),
  scope: z
    .looseObject({
      botId: z.string(),
      totalChats: z.number(),
      visitedChats: z.array(z.string()),
      notVisited: z.number(),
    })
    .optional(),
  reason: z.string().optional(),
  notice: z.string().optional(),
  failure: z
    .looseObject({ phase: z.string(), category: z.string(), message: z.string().optional() })
    .optional(),
  selectedModel: z.looseObject({ provider: z.string(), model: z.string() }).nullable().optional(),
});
export const DreamJob = z.looseObject({
  id: z.string().min(1),
  botId: z.string(),
  chatId: z.string(),
  requestId: z.string(),
  status: z.string(),
  created: z.number(),
  deadline: z.number(),
  report: DreamReport,
});
export const DreamUndone = z.strictObject({
  jobId: z.string().min(1),
  restored: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  undoneAt: z.number(),
});
export const DreamStart = z.strictObject({ requestId: RequestId });
export const DreamExclusionChange = z.strictObject({
  excluded: z.boolean(),
  expectedRevision: z.number().int().positive(),
  actionId: RequestId,
});
export const DreamExclusion = z.strictObject({
  chatId: z.string(),
  excluded: z.boolean(),
  revision: z.number().int().positive(),
});

const NightlySpec = z.looseObject({
  type: z.literal('daily'),
  time: z.string(),
  timezone: z.string(),
});
const NightlyPreview = {
  id: z.string().min(1),
  spec: NightlySpec,
  nextDue: z.number(),
  occurrences: z.array(z.number()),
  limits: z.string(),
};
export const DreamPreview = z.looseObject({ ...NightlyPreview, botId: z.string() });
export const DreamPreviewAsk = z.strictObject({ time: Time });
export const DreamConfigure = z.union([
  z.strictObject({ previewId: z.string().min(1), confirmed: z.literal(true) }),
  z.strictObject({ enabled: z.literal(false) }),
]);
export const DreamSettings = z.looseObject({
  botId: z.string(),
  enabled: z.boolean(),
  spec: NightlySpec.nullable(),
  nextDue: z.number().nullable(),
  lastDay: z.string().optional(),
});

export const DreamAllRun = z.looseObject({
  id: z.string().min(1),
  requestId: z.string(),
  status: z.string(),
  created: z.number(),
  finished: z.number().nullable(),
  items: z.array(
    z.looseObject({
      botId: z.string(),
      status: z.string(),
      reason: z.string().nullable(),
      jobId: z.string().nullable(),
      chatId: z.string().nullable(),
      summary: z
        .looseObject({
          covered: z.number().int(),
          notes: z.number().int(),
          resolved: z.number().int(),
          reason: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
});
export const DreamAllPreview = z.looseObject({
  ...NightlyPreview,
  bots: z.array(
    z.looseObject({
      botId: z.string(),
      chats: z.number().int(),
      totalChats: z.number().int(),
      eligible: z.boolean(),
    }),
  ),
});
export const DreamAllNightly = z.looseObject({
  enabled: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  time: z.string().nullable(),
  timezone: z.string().nullable(),
  mixed: z.boolean(),
  changed: z.array(z.string()),
  skipped: z.array(z.string()).optional(),
});

export function parseDreamJob(input: unknown): Output.DreamJob {
  const result = DreamJob.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm dreaming. Reload before starting another pass.');
  return result.data;
}

export function parseDreamUndone(input: unknown): Output.DreamUndone {
  const result = DreamUndone.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the undo. Reload to see your notes.');
  return result.data;
}

export function parseDreamPreview(input: unknown): Output.DreamPreview {
  const result = DreamPreview.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the nightly preview. Try again.');
  return result.data;
}

export function parseDreamSettings(input: unknown): Output.DreamSettings {
  const result = DreamSettings.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the nightly setting. Reload before trying again.');
  return result.data;
}

export function parseDreamExclusion(input: unknown): Output.DreamExclusion {
  const result = DreamExclusion.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm dream exclusion. Reload before trying again.');
  return result.data;
}

export function parseDreamAllRun(input: unknown): Output.DreamAllRun {
  const result = DreamAllRun.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the dream run. Reload before starting another run.');
  return result.data;
}

export function parseDreamAllPreview(input: unknown): Output.DreamAllPreview {
  const result = DreamAllPreview.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the nightly preview. Try again.');
  return result.data;
}

export function parseDreamAllNightly(input: unknown): Output.DreamAllNightly {
  const result = DreamAllNightly.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the nightly settings. Reload before trying again.');
  return result.data;
}
