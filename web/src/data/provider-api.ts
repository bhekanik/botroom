import {
  parseModelSettingSaved,
  parseBackgroundModelSaved,
  parseBackgroundModelUndone,
  parseModelFallbackSaved,
  parseHouseholdShared,
  parseSubscription,
  parseSubscriptionLogin,
  parseSubscriptionSubmitted,
  parseSubscriptionModels,
  parseCustomProvider,
  parseCustomProviders,
  parseCustomProviderTested,
  parseOpenRouter,
  parseUsage,
} from '../../../contracts/generated/client.generated.mjs';
import { getV1, postV1 } from '@/data/api';
import type {
  BackgroundModelSet,
  BudgetSet,
  CustomFilter,
  CustomModelAdd,
  CustomModelEnable,
  CustomProviderInput,
  FixedCostAdd,
  HouseholdShare,
  ModelEnable,
  ModelFallbackSameModel,
  ModelFallbackSet,
  ModelFallbackUndo,
  ModelSettingSet,
  ModelSettingUndo,
  NoBody,
  OpenRouterKey,
  SubscriptionRespond,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const none = {} satisfies NoBody;
const custom = (providerId: string) => `/api/v1/providers/custom/${part(providerId)}`;

export const readUsage = (month: string | null, signal?: AbortSignal) =>
  getV1<unknown>(
    month ? `/api/v1/usage?${new URLSearchParams({ month })}` : '/api/v1/usage',
    signal,
  ).then(parseUsage);
export const setBudget = (change: BudgetSet) =>
  postV1<unknown>('/api/v1/budgets', change).then(parseUsage);
export const addFixedCost = (change: FixedCostAdd) =>
  postV1<unknown>('/api/v1/fixed-costs', change).then(parseUsage);
export const removeFixedCost = (id: string) =>
  postV1<unknown>(`/api/v1/fixed-costs/${part(id)}/remove`, none).then(parseUsage);

export const readOpenRouter = (signal?: AbortSignal) =>
  getV1<unknown>('/api/v1/providers/openrouter', signal).then(parseOpenRouter);
export const setOpenRouterKey = (key: string) =>
  postV1<unknown>('/api/v1/providers/openrouter/key', { key } satisfies OpenRouterKey).then(
    parseOpenRouter,
  );
export const removeOpenRouterKey = () =>
  postV1<unknown>('/api/v1/providers/openrouter/key/remove', none).then(parseOpenRouter);
export const enableOpenRouterModel = (change: ModelEnable) =>
  postV1<unknown>('/api/v1/providers/openrouter/models/enabled', change).then(parseOpenRouter);
export const refreshOpenRouter = () =>
  postV1<unknown>('/api/v1/providers/openrouter/refresh', none).then(parseOpenRouter);
export const setRankingsKey = (key: string) =>
  postV1<unknown>('/api/v1/providers/openrouter/rankings/key', {
    key,
  } satisfies OpenRouterKey).then(parseOpenRouter);
export const removeRankingsKey = () =>
  postV1<unknown>('/api/v1/providers/openrouter/rankings/key/remove', none).then(parseOpenRouter);

export const readCustomProviders = (signal?: AbortSignal) =>
  getV1<unknown>('/api/v1/providers/custom', signal).then(parseCustomProviders);
export const testCustomProvider = (input: CustomProviderInput) =>
  postV1<unknown>('/api/v1/providers/custom/test', input).then(parseCustomProviderTested);
export const createCustomProvider = (input: CustomProviderInput) =>
  postV1<unknown>('/api/v1/providers/custom', input).then(parseCustomProvider);
export const refreshCustomProvider = (providerId: string) =>
  postV1<unknown>(`${custom(providerId)}/refresh`, none).then(parseCustomProvider);
export const setCustomFilter = (providerId: string, filter: CustomFilter['filter']) =>
  postV1<unknown>(`${custom(providerId)}/filter`, { filter } satisfies CustomFilter).then(
    parseCustomProvider,
  );
export const enableCustomModel = (providerId: string, change: CustomModelEnable) =>
  postV1<unknown>(`${custom(providerId)}/models/enabled`, change).then(parseCustomProvider);
export const addCustomModel = (providerId: string, model: string) =>
  postV1<unknown>(`${custom(providerId)}/models`, { model } satisfies CustomModelAdd).then(
    parseCustomProvider,
  );
export const removeCustomProvider = (providerId: string) =>
  postV1<unknown>(`${custom(providerId)}/remove`, none).then(parseCustomProviders);

export const readSubscription = (signal?: AbortSignal) =>
  getV1<unknown>('/api/v1/providers/subscription', signal).then(parseSubscription);
export const startSubscription = () =>
  postV1<unknown>('/api/v1/providers/subscription/flows', none).then(parseSubscriptionLogin);
export const respondSubscription = (flowId: string, change: SubscriptionRespond) =>
  postV1<unknown>(`/api/v1/providers/subscription/flows/${part(flowId)}/respond`, change).then(
    parseSubscriptionSubmitted,
  );
export const cancelSubscription = (flowId: string) =>
  postV1<unknown>(`/api/v1/providers/subscription/flows/${part(flowId)}/cancel`, none).then(
    parseSubscriptionLogin,
  );
export const signOutSubscription = () =>
  postV1<unknown>('/api/v1/providers/subscription/sign-out', none).then(parseSubscriptionModels);
export const refreshSubscription = () =>
  postV1<unknown>('/api/v1/providers/subscription/refresh', none).then(parseSubscriptionModels);

export const setModelSetting = (job: string, change: ModelSettingSet) =>
  postV1<unknown>(`/api/v1/model-settings/${part(job)}`, change).then(parseModelSettingSaved);
export const undoModelSetting = (job: string, change: ModelSettingUndo) =>
  postV1<unknown>(`/api/v1/model-settings/${part(job)}/undo`, change).then(parseModelSettingSaved);
export const setBackgroundModel = (job: string, change: BackgroundModelSet) =>
  postV1<unknown>(`/api/v1/background-models/${part(job)}`, change).then(parseBackgroundModelSaved);
export const undoBackgroundModel = (job: string, change: ModelSettingUndo) =>
  postV1<unknown>(`/api/v1/background-models/${part(job)}/undo`, change).then(
    parseBackgroundModelUndone,
  );
export const setModelFallback = (change: ModelFallbackSet) =>
  postV1<unknown>('/api/v1/model-fallback', change).then(parseModelFallbackSaved);
export const undoModelFallback = (change: ModelFallbackUndo) =>
  postV1<unknown>('/api/v1/model-fallback/undo', change).then(parseModelFallbackSaved);
export const setSameModel = (change: ModelFallbackSameModel) =>
  postV1<unknown>('/api/v1/model-fallback/same-model', change).then(parseModelFallbackSaved);

export const shareWithHousehold = (change: HouseholdShare) =>
  postV1<unknown>('/api/v1/household/sharing', change).then(parseHouseholdShared);
