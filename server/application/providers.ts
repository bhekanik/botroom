import {
  BackgroundModelSaved,
  BackgroundModelSet,
  BackgroundModelUndone,
  BudgetSet,
  CustomFilter,
  CustomModelAdd,
  CustomModelEnable,
  CustomProvider,
  CustomProviderInput,
  CustomProviders,
  CustomProviderTested,
  NoBody,
  FixedCostAdd,
  HouseholdShare,
  HouseholdShared,
  ModelEnable,
  ModelFallbackSameModel,
  ModelFallbackSaved,
  ModelFallbackSet,
  ModelFallbackUndo,
  ModelSettingSaved,
  ModelSettingSet,
  ModelSettingUndo,
  OpenRouterKey,
  OpenRouterView,
  SubscriptionRespond,
  SubscriptionLogin,
  SubscriptionSubmitted,
  SubscriptionModels,
  SubscriptionView,
  Usage,
  UsageQuery,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly, wholeAccountRead } from './refusals.ts';

export type ProviderDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  usage: (principal: Principal, month: string | undefined) => unknown;
  setBudget: (
    principal: Principal,
    change: { source: string; monthlyUsd?: number | null | undefined },
  ) => unknown;
  addFixedCost: (principal: Principal, change: { name: string; monthlyUsd: number }) => unknown;
  removeFixedCost: (principal: Principal, id: string) => unknown;
  openrouter: (
    principal: Principal,
    action: 'read' | 'refresh' | 'key.remove' | 'rankings.key.remove',
  ) => Promise<unknown>;
  setOpenrouterKey: (
    principal: Principal,
    key: string,
    kind: 'key' | 'rankings',
  ) => Promise<unknown>;
  enableOpenrouterModel: (
    principal: Principal,
    change: { id: string; enabled: boolean },
  ) => Promise<unknown>;
  customProviders: (principal: Principal) => unknown;
  testCustomProvider: (principal: Principal, input: object) => Promise<unknown>;
  createCustomProvider: (principal: Principal, input: object) => Promise<unknown>;
  changeCustomProvider: (
    principal: Principal,
    providerId: string,
    change:
      | { refresh: true }
      | { filter: unknown }
      | { model: string; enabled: boolean }
      | { addModel: string }
      | { remove: true },
  ) => Promise<unknown>;
  subscription: (principal: Principal) => unknown;
  startSubscription: (principal: Principal) => Promise<unknown>;
  respondSubscription: (
    principal: Principal,
    flowId: string,
    change: { promptId: string; value: string },
  ) => unknown;
  cancelSubscription: (principal: Principal, flowId: string) => unknown;
  signOutSubscription: (principal: Principal) => Promise<unknown>;
  refreshSubscription: (principal: Principal) => Promise<unknown>;
  setModelSetting: (
    principal: Principal,
    job: string,
    change: { value: unknown; expectedRevision: number },
  ) => unknown;
  undoModelSetting: (
    principal: Principal,
    job: string,
    change: { id: number; expectedRevision: number },
  ) => unknown;
  setBackgroundModel: (
    principal: Principal,
    job: string,
    change: { value: { provider: string; model: string } | null; expectedRevision: number },
  ) => unknown;
  undoBackgroundModel: (
    principal: Principal,
    job: string,
    change: { id: number; expectedRevision: number },
  ) => unknown;
  setModelFallback: (
    principal: Principal,
    change: { models: { provider: string; model: string }[]; expectedRevision: number },
  ) => Promise<unknown>;
  undoModelFallback: (
    principal: Principal,
    change: { id: number; expectedRevision: number },
  ) => Promise<unknown>;
  setSameModel: (
    principal: Principal,
    change: { sameModel: boolean; expectedRevision: number },
  ) => unknown;
  shareWithHousehold: (
    principal: Principal,
    change: { service: string; enabled: boolean },
  ) => unknown;
};

const parseMonth = (query: Record<string, string | undefined>) => {
  const { month } = parseInput(UsageQuery, query, '?month=YYYY-MM or no query');
  return month === '' ? undefined : month;
};

export function createProviderApplication(deps: ProviderDependencies) {
  async function run<R>(
    principal: Principal,
    out: { parse: (value: unknown) => R },
    act: () => unknown,
  ): Promise<R> {
    await deps.assertPrincipal(principal);
    let result: unknown;
    try {
      result = await act();
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  async function write<T, R>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    out: { parse: (value: unknown) => R },
    act: (change: T) => unknown,
  ): Promise<R> {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    return run(principal, out, () => act(change));
  }
  async function bare<R>(
    principal: Principal,
    what: string,
    out: { parse: (value: unknown) => R },
    act: () => unknown,
  ): Promise<R> {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    return run(principal, out, act);
  }
  const custom = <T, R>(
    principal: Principal,
    what: string,
    providerId: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    out: { parse: (value: unknown) => R },
    change: (parsed: T) => Parameters<ProviderDependencies['changeCustomProvider']>[2],
  ) =>
    write(principal, what, shape, schema, input, out, (parsed: T) =>
      deps.changeCustomProvider(principal, providerId, change(parsed)),
    );

  return {
    readUsage: async (principal: Principal, query: Record<string, string | undefined>) => {
      const month = parseMonth(query);
      await deps.assertPrincipal(principal);
      wholeAccountRead(principal, 'usage');
      return run(principal, Usage, () => deps.usage(principal, month));
    },
    setBudget: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change a spending limit',
        '{source, monthlyUsd}',
        BudgetSet,
        input,
        Usage,
        (change) => deps.setBudget(principal, change),
      ),
    addFixedCost: (principal: Principal, input: unknown) =>
      write(
        principal,
        'add a fixed cost',
        '{name, monthlyUsd}',
        FixedCostAdd,
        input,
        Usage,
        (change) => deps.addFixedCost(principal, change),
      ),
    removeFixedCost: (principal: Principal, id: string, input: unknown) =>
      write(principal, 'remove a fixed cost', 'an empty body', NoBody, input, Usage, () =>
        deps.removeFixedCost(principal, id),
      ),

    readOpenrouter: (principal: Principal) =>
      bare(principal, 'read the OpenRouter settings', OpenRouterView, () =>
        deps.openrouter(principal, 'read'),
      ),
    setOpenrouterKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'save an OpenRouter key',
        '{key}',
        OpenRouterKey,
        input,
        OpenRouterView,
        ({ key }) => deps.setOpenrouterKey(principal, key, 'key'),
      ),
    removeOpenrouterKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'remove the OpenRouter key',
        'an empty body',
        NoBody,
        input,
        OpenRouterView,
        () => deps.openrouter(principal, 'key.remove'),
      ),
    enableOpenrouterModel: (principal: Principal, input: unknown) =>
      write(
        principal,
        'choose which OpenRouter models are listed',
        '{id, enabled}',
        ModelEnable,
        input,
        OpenRouterView,
        (change) => deps.enableOpenrouterModel(principal, change),
      ),
    refreshOpenrouter: (principal: Principal, input: unknown) =>
      write(
        principal,
        'refresh the OpenRouter models',
        'an empty body',
        NoBody,
        input,
        OpenRouterView,
        () => deps.openrouter(principal, 'refresh'),
      ),
    setRankingsKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'save the Artificial Analysis key',
        '{key}',
        OpenRouterKey,
        input,
        OpenRouterView,
        ({ key }) => deps.setOpenrouterKey(principal, key, 'rankings'),
      ),
    removeRankingsKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'remove the Artificial Analysis key',
        'an empty body',
        NoBody,
        input,
        OpenRouterView,
        () => deps.openrouter(principal, 'rankings.key.remove'),
      ),

    listCustomProviders: (principal: Principal) =>
      bare(principal, 'read the providers', CustomProviders, () => deps.customProviders(principal)),
    testCustomProvider: (principal: Principal, input: unknown) =>
      write(
        principal,
        'test a provider',
        '{name, baseUrl, key, reachVia?, filter?, models?}',
        CustomProviderInput,
        input,
        CustomProviderTested,
        (change) => deps.testCustomProvider(principal, change),
      ),
    createCustomProvider: (principal: Principal, input: unknown) =>
      write(
        principal,
        'add a provider',
        '{name, baseUrl, key, reachVia?, filter?, models?}',
        CustomProviderInput,
        input,
        CustomProvider,
        (change) => deps.createCustomProvider(principal, change),
      ),
    refreshCustomProvider: (principal: Principal, providerId: string, input: unknown) =>
      custom(
        principal,
        'refresh a provider',
        providerId,
        'an empty body',
        NoBody,
        input,
        CustomProvider,
        () => ({ refresh: true }),
      ),
    filterCustomProvider: (principal: Principal, providerId: string, input: unknown) =>
      custom(
        principal,
        "change a provider's model filter",
        providerId,
        '{filter}',
        CustomFilter,
        input,
        CustomProvider,
        ({ filter }) => ({ filter }),
      ),
    enableCustomModel: (principal: Principal, providerId: string, input: unknown) =>
      custom(
        principal,
        'choose which provider models are listed',
        providerId,
        '{model, enabled}',
        CustomModelEnable,
        input,
        CustomProvider,
        ({ model, enabled }) => ({ model, enabled }),
      ),
    addCustomModel: (principal: Principal, providerId: string, input: unknown) =>
      custom(
        principal,
        'add a provider model',
        providerId,
        '{model}',
        CustomModelAdd,
        input,
        CustomProvider,
        ({ model }) => ({ addModel: model }),
      ),
    removeCustomProvider: (principal: Principal, providerId: string, input: unknown) =>
      custom(
        principal,
        'remove a provider',
        providerId,
        'an empty body',
        NoBody,
        input,
        CustomProviders,
        () => ({ remove: true }),
      ),

    readSubscription: (principal: Principal) =>
      bare(principal, 'read the sign-in', SubscriptionView, () => deps.subscription(principal)),
    startSubscription: (principal: Principal, input: unknown) =>
      write(
        principal,
        'start a ChatGPT sign-in',
        'an empty body',
        NoBody,
        input,
        SubscriptionLogin,
        () => deps.startSubscription(principal),
      ),
    respondSubscription: (principal: Principal, flowId: string, input: unknown) =>
      write(
        principal,
        'finish a ChatGPT sign-in',
        '{promptId, value}',
        SubscriptionRespond,
        input,
        SubscriptionSubmitted,
        (change) => deps.respondSubscription(principal, flowId, change),
      ),
    cancelSubscription: (principal: Principal, flowId: string, input: unknown) =>
      write(
        principal,
        'cancel a ChatGPT sign-in',
        'an empty body',
        NoBody,
        input,
        SubscriptionLogin,
        () => deps.cancelSubscription(principal, flowId),
      ),
    signOutSubscription: (principal: Principal, input: unknown) =>
      write(
        principal,
        'sign out of ChatGPT',
        'an empty body',
        NoBody,
        input,
        SubscriptionModels,
        () => deps.signOutSubscription(principal),
      ),
    refreshSubscription: (principal: Principal, input: unknown) =>
      write(
        principal,
        'refresh the subscription models',
        'an empty body',
        NoBody,
        input,
        SubscriptionModels,
        () => deps.refreshSubscription(principal),
      ),

    setModelSetting: (principal: Principal, job: string, input: unknown) =>
      write(
        principal,
        'change which models are used',
        '{value, expectedRevision}',
        ModelSettingSet,
        input,
        ModelSettingSaved,
        (change) => deps.setModelSetting(principal, job, change),
      ),
    undoModelSetting: (principal: Principal, job: string, input: unknown) =>
      write(
        principal,
        'undo a model choice',
        '{id, expectedRevision}',
        ModelSettingUndo,
        input,
        ModelSettingSaved,
        (change) => deps.undoModelSetting(principal, job, change),
      ),
    setBackgroundModel: (principal: Principal, job: string, input: unknown) =>
      write(
        principal,
        'choose a background model',
        '{value, expectedRevision}',
        BackgroundModelSet,
        input,
        BackgroundModelSaved,
        (change) => deps.setBackgroundModel(principal, job, change),
      ),
    undoBackgroundModel: (principal: Principal, job: string, input: unknown) =>
      write(
        principal,
        'undo a background model',
        '{id, expectedRevision}',
        ModelSettingUndo,
        input,
        BackgroundModelUndone,
        (change) => deps.undoBackgroundModel(principal, job, change),
      ),
    setModelFallback: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change the fallback models',
        '{models, expectedRevision}',
        ModelFallbackSet,
        input,
        ModelFallbackSaved,
        (change) => deps.setModelFallback(principal, change),
      ),
    undoModelFallback: (principal: Principal, input: unknown) =>
      write(
        principal,
        'undo a fallback change',
        '{id, expectedRevision}',
        ModelFallbackUndo,
        input,
        ModelFallbackSaved,
        (change) => deps.undoModelFallback(principal, change),
      ),
    setSameModel: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change how the same model is routed',
        '{sameModel, expectedRevision}',
        ModelFallbackSameModel,
        input,
        ModelFallbackSaved,
        (change) => deps.setSameModel(principal, change),
      ),

    shareWithHousehold: (principal: Principal, input: unknown) =>
      write(
        principal,
        'share keys with the household',
        '{service, enabled}',
        HouseholdShare,
        input,
        HouseholdShared,
        (change) => deps.shareWithHousehold(principal, change),
      ),
  };
}
export type ProviderApplication = ReturnType<typeof createProviderApplication>;
