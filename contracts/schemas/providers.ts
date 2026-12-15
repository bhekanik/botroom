import { z } from 'zod';

const Revision = z.number().int().nonnegative();

export const UsageQuery = z.strictObject({ month: z.string().optional() });
export { Usage } from './usage.ts';
export const BudgetSet = z.strictObject({
  source: z.string(),
  monthlyUsd: z.number().nullable().optional(),
});
export const FixedCostAdd = z.strictObject({ name: z.string(), monthlyUsd: z.number() });
export const NoBody = z.strictObject({});

export { OpenRouterView } from './openrouter.ts';
export const OpenRouterKey = z.strictObject({ key: z.string() });
export const ModelEnable = z.strictObject({ id: z.string().min(1), enabled: z.boolean() });

export { CustomProvider, CustomProviders, CustomProviderTested } from './custom-providers.ts';
export const CustomProviderInput = z.strictObject({
  name: z.string(),
  baseUrl: z.string(),
  key: z.string(),
  reachVia: z.string().nullable().optional(),
  filter: z.union([z.string(), z.array(z.string())]).optional(),
  models: z.array(z.string()).optional(),
});
export const CustomFilter = z.strictObject({ filter: z.union([z.string(), z.array(z.string())]) });
export const CustomModelEnable = z.strictObject({ model: z.string().min(1), enabled: z.boolean() });
export const CustomModelAdd = z.strictObject({ model: z.string().min(1) });

export {
  SubscriptionView,
  SubscriptionLogin,
  SubscriptionSubmitted,
  SubscriptionModels,
  SubscriptionStep,
} from './subscription.ts';
export const SubscriptionRespond = z.strictObject({
  promptId: z.string().min(1),
  value: z.string(),
});

export const ModelSettingSet = z.strictObject({ value: z.unknown(), expectedRevision: Revision });
export const ModelSettingUndo = z.strictObject({ id: Revision, expectedRevision: Revision });
export {
  ModelSettingSaved,
  BackgroundModelSaved,
  BackgroundModelUndone,
  ModelFallbackSaved,
  HouseholdShared,
} from './provider-preferences.ts';
export const BackgroundModelSet = z.strictObject({
  value: z.strictObject({ provider: z.string(), model: z.string() }).nullable(),
  expectedRevision: Revision,
});
const ModelChoice = z.strictObject({ provider: z.string(), model: z.string() });
export const ModelFallbackSet = z.strictObject({
  models: z.array(ModelChoice),
  expectedRevision: Revision,
});
export const ModelFallbackUndo = z.strictObject({ id: Revision, expectedRevision: Revision });
export const ModelFallbackSameModel = z.strictObject({
  sameModel: z.boolean(),
  expectedRevision: Revision,
});

export const HouseholdShare = z.strictObject({ service: z.string(), enabled: z.boolean() });

export const PROVIDER_OPERATIONS = [
  'usage.read',
  'budget.set',
  'fixed_cost.add',
  'fixed_cost.remove',
  'openrouter.read',
  'openrouter.key.set',
  'openrouter.key.remove',
  'openrouter.model.enable',
  'openrouter.refresh',
  'rankings.key.set',
  'rankings.key.remove',
  'custom_provider.list',
  'custom_provider.test',
  'custom_provider.create',
  'custom_provider.refresh',
  'custom_provider.filter',
  'custom_provider.model.enable',
  'custom_provider.model.add',
  'custom_provider.remove',
  'subscription.read',
  'subscription.start',
  'subscription.respond',
  'subscription.cancel',
  'subscription.sign_out',
  'subscription.refresh',
  'model_setting.set',
  'model_setting.undo',
  'background_model.set',
  'background_model.undo',
  'model_fallback.set',
  'model_fallback.undo',
  'model_fallback.same_model',
  'household.share',
] as const;
