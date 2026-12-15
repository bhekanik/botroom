import { z } from '../schemas/schema.ts';
import {
  bool,
  int,
  outputMaybe as maybe,
  outputList as list,
  optText,
  text,
  strings,
} from './client-values.ts';
import { ModelRefSchema as Ref } from './workspace-client.ts';
export const ElsewhereSchema = z.enum(['route', 'list']).nullable().catch(null);
const Using = z.looseObject({
  source: text,
  unavailable: bool,
  revision: int,
  elsewhere: ElsewhereSchema,
  model: maybe(z.looseObject({ provider: text, id: text, name: text })),
  chosen: maybe(Ref),
});
export const ModelSettingsSchema = z.looseObject({
  picker: z.looseObject({ show: strings, hide: strings, revision: int }),
  jobs: z.looseObject({ new_bot: Using, dream: Using }),
});

export const BackgroundEntrySchema = z.looseObject({
  chosen: maybe(Ref),
  inherited: bool,
  revision: int,
  skip: z.enum(['no_key', 'not_offered', 'images', 'cap', 'overall_cap']).nullable().catch(null),
  model: maybe(z.looseObject({ provider: text, id: text, name: text })),
});
export const BackgroundModelsSchema = z.looseObject({
  subscription: bool,
  dream: BackgroundEntrySchema,
  understanding: maybe(BackgroundEntrySchema),
});

const BackgroundEnvelope = z.looseObject({ backgroundModels: BackgroundModelsSchema });
export function parseWorkspaceBackground(input: unknown) {
  return BackgroundEnvelope.safeParse(input).data?.backgroundModels ?? null;
}
const ModelSettingsEnvelope = z.looseObject({ modelSettings: ModelSettingsSchema });
export function parseWorkspaceModelSettings(input: unknown) {
  const envelope = ModelSettingsEnvelope.safeParse(input);
  return envelope.success ? envelope.data.modelSettings : null;
}

export const FallbackModelSchema = z.looseObject({
  provider: text,
  model: text,
  name: text,
  payPerUse: bool,
  available: bool,
});
const SameModelSchema = z.looseObject({ enabled: bool, revision: int });
export const FallbackSchema = z.looseObject({
  models: list(FallbackModelSchema),
  revision: int,
  limit: int,
  maxAttempts: int,
  sameModel: maybe(SameModelSchema),
});
export const ModelAttemptSchema = z.looseObject({
  provider: text,
  model: text,
  outcome: text,
  failure: optText,
});
export function parseWorkspaceFallback(input: unknown) {
  return maybe(FallbackSchema).parse(input);
}
export function parseWorkspaceAttempts(input: unknown) {
  return list(ModelAttemptSchema).parse(input);
}

export const ModelDelegationResultSchema = z.looseObject({
  chatId: z.union([z.string(), z.number()]).optional().catch(undefined),
  reply: z.string().optional().catch(undefined),
  delegatedTaskId: z.string().optional().catch(undefined),
  rescue: z
    .looseObject({ notice: z.string().optional().catch(undefined) })
    .optional()
    .catch(undefined),
  modelAttempts: z.array(ModelAttemptSchema).optional().catch(undefined),
});

export const MODEL_VIEW_OUTPUTS = {
  WorkspaceModelDelegationResult: ModelDelegationResultSchema,
  WorkspaceModelFallbackModel: FallbackModelSchema,
  WorkspaceModelFallback: FallbackSchema,
  WorkspaceModelAttempt: ModelAttemptSchema,
  WorkspaceModelElsewhere: ElsewhereSchema,
  WorkspaceModelSettings: ModelSettingsSchema,
  WorkspaceModelBackground: BackgroundEntrySchema,
  WorkspaceModelBackgroundModels: BackgroundModelsSchema,
};
