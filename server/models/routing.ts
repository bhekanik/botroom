import { ModelFallback } from './model-fallback.ts';
import { sameModelRoutes } from './model-identity.ts';
import { OPENROUTER } from './openrouter.ts';
import { isCustomProvider } from '../vault/index.ts';
import type { Context } from '@earendil-works/pi-ai';
import type { Store } from '../store/index.ts';
import type { Credentials } from '../vault/index.ts';
import type { CustomProviders } from './custom-providers.ts';
import type { FallbackRouting } from './metered-models.ts';
import type { RouteCandidate } from './model-identity.ts';
import type { ModelRef, ModelSet } from './model-ref.ts';
import type { OpenRouter } from './openrouter.ts';
import type { SubscriptionAccounts } from './subscriptions.ts';

export type UsableModel = {
  provider: string;
  id: string;
  name: string;
  payPerUse: boolean;
  input?: string[] | undefined;
};
export type ModelRoutingDeps = {
  store: Store;
  subscriptions: SubscriptionAccounts;
  openrouter: OpenRouter;
  customProviders: CustomProviders;
  credentials: Credentials;
  guardedModels: ModelSet;
  readonly choices: { provider: string; id: string; name?: string }[];
  readonly live: { touch(): void };
};

export function createModelRouting(deps: ModelRoutingDeps) {
  const { store, subscriptions, openrouter, customProviders, credentials, guardedModels } = deps;
  const usableModels = (account: string): UsableModel[] => [
    ...subscriptions.choicesOf(account).map((m) => ({
      provider: m.provider,
      id: m.id,
      name: m.name || m.id,
      payPerUse: false,
      input: m.input,
    })),
    ...openrouter.choices(account).map((m) => ({
      provider: m.provider,
      id: m.id,
      name: m.name || m.id,
      payPerUse: true,
      input: m.input,
    })),
    ...customProviders.choices(account).map((m) => ({
      provider: m.provider,
      id: m.id,
      name: m.name || m.id,
      payPerUse: true,
      input: m.input,
    })),
  ];
  const usableModelsNow = async (account: string) => {
    await openrouter.catalog(account).catch(() => null);
    return usableModels(account);
  };
  const modelFallback = new ModelFallback(store, { usable: usableModels });
  const modelName = (account: string, ref: ModelRef): string =>
    usableModels(account).find((m) => m.provider === ref.provider && m.id === ref.model)?.name ||
    deps.choices.find((m) => m.provider === ref.provider && m.id === ref.model)?.name ||
    ref.model;
  const hasImages = (context: Context | null) =>
    (context?.messages || []).some(
      (message) =>
        Array.isArray(message.content) && message.content.some((part) => part?.type === 'image'),
    );
  const describeModel = (
    account: string,
    { provider, model }: ModelRef,
    usable = usableModels(account),
  ): RouteCandidate => {
    const known = usable.find((m) => m.provider === provider && m.id === model);
    let piName: string | null = null;
    if (!known && !isCustomProvider(provider)) {
      try {
        piName = guardedModels.getModel(provider, model)?.name ?? null;
      } catch {}
    }
    return {
      provider,
      id: model,
      name:
        known?.name ||
        deps.choices.find((m) => m.provider === provider && m.id === model)?.name ||
        piName ||
        model,
      canonicalSlug: provider === OPENROUTER ? openrouter.canonicalSlug(account, model) : null,
      payPerUse: !!known?.payPerUse,
    };
  };
  const VERSIONED_MODEL_RE = /^([a-z][a-z0-9-]*?)-(\d+(?:\.\d+)*)(-[a-z][a-z0-9-]*)?$/i;
  const parseVersion = (text: string) => text.split('.').map((part) => Number(part));
  const compareVersions = (a: number[], b: number[]) => {
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  };
  const subscriptionSuccessor = (account: string, ref: ModelRef): ModelRef | null => {
    if (ref.provider === OPENROUTER || isCustomProvider(ref.provider)) return null;
    const offered = subscriptions.choicesOf(account).filter((m) => m.provider === ref.provider);
    if (!offered.length || offered.some((m) => m.id === ref.model)) return null;
    const parsed = VERSIONED_MODEL_RE.exec(ref.model);
    if (!parsed) return null;
    const [, rawPrefix, rawVersion, rawSuffix] = parsed;
    const prefix = rawPrefix!.toLowerCase();
    const version = parseVersion(rawVersion!);
    const suffix = (rawSuffix ?? '').toLowerCase();
    const upgrades = offered
      .map((model) => {
        const candidate = VERSIONED_MODEL_RE.exec(model.id);
        if (!candidate) return null;
        if (candidate[1]!.toLowerCase() !== prefix || (candidate[3] ?? '').toLowerCase() !== suffix)
          return null;
        const candidateVersion = parseVersion(candidate[2]!);
        return compareVersions(candidateVersion, version) > 0
          ? { model, version: candidateVersion }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => compareVersions(b.version, a.version));
    const pick = upgrades[0]?.model;
    return pick ? { provider: pick.provider, model: pick.id } : null;
  };
  const routesNow = (account: string, ref: ModelRef) => {
    if (!modelFallback.sameModel(account)) return [];
    const usable = usableModels(account);
    const routes = sameModelRoutes(
      describeModel(account, ref, usable),
      usable.map((m) => describeModel(account, { provider: m.provider, model: m.id }, usable)),
    );
    const successor = subscriptionSuccessor(account, ref);
    if (
      successor &&
      !routes.some((r) => r.provider === successor.provider && r.model === successor.model)
    )
      routes.push(successor);
    return routes;
  };
  const routesFor = async (account: string, ref: ModelRef) => {
    if (!modelFallback.sameModel(account)) return [];
    await openrouter.catalog(account).catch(() => null);
    return routesNow(account, ref);
  };
  const fallback = {
    ledger: modelFallback,
    chain: (account) => modelFallback.chain(account),
    name: modelName,
    routes: routesFor,
    changed: () => deps.live.touch(),
    route: (account, provider) => customProviders.nameOf(account, provider),
    limit: (account, ref, resetMs) => modelFallback.limit(account, ref, { resetMs }),
    limitedUntil: (account, ref) => modelFallback.limitedUntil(account, ref),
    answered: (account, ref) => modelFallback.clearLimit(account, ref.provider, ref.model),
    resolve: (account, ref, context) => {
      if (ref.provider === OPENROUTER) {
        if (!credentials.forAccount(account, OPENROUTER).credential) return { skip: 'no_key' };
        if (!openrouter.knows(account, ref.model)) return { skip: 'not_offered' };
      } else if (isCustomProvider(ref.provider)) {
        if (!customProviders.knows(account, ref.provider, ref.model))
          return { skip: 'not_offered' };
      } else if (
        !subscriptions
          .choicesOf(account)
          .some((m) => m.provider === ref.provider && m.id === ref.model)
      )
        return { skip: 'not_offered' };
      const model = isCustomProvider(ref.provider)
        ? customProviders.piModel(ref.provider, ref.model, account)
        : guardedModels.getModel(ref.provider, ref.model);
      if (!model) return { skip: 'not_offered' };
      if (hasImages(context) && !(model.input || []).includes('image')) return { skip: 'images' };
      return { model };
    },
  } as Omit<FallbackRouting, 'plan'> as FallbackRouting & {
    plan: NonNullable<FallbackRouting['plan']>;
  };
  fallback.plan = (account, selected) => {
    if (!account) return null;
    const runs = (ref: ModelRef) => !fallback.resolve(account, ref, null).skip;
    const list = modelFallback.chain(account);
    if (selected) {
      const ref = { provider: selected.provider, model: selected.id };
      return runs(ref) || routesNow(account, ref).some(runs) || list.some(runs) ? selected : null;
    }
    const first = list.find(runs);
    return first ? { provider: first.provider, id: first.model } : null;
  };
  const elsewhere = (
    account: string,
    ref: { provider?: string | null; model?: string | null } | null | undefined,
  ): 'route' | 'list' | null => {
    if (
      !ref?.provider ||
      !ref.model ||
      subscriptions
        .choicesOf(account)
        .some((m) => m.provider === ref.provider && m.id === ref.model)
    )
      return null;
    const runs = (route: ModelRef) => !fallback.resolve(account, route, null).skip;
    if (routesNow(account, { provider: ref.provider, model: ref.model }).some(runs)) return 'route';
    return modelFallback.chain(account).some(runs) ? 'list' : null;
  };
  return {
    usableModels,
    usableModelsNow,
    modelFallback,
    modelName,
    describeModel,
    routesNow,
    routesFor,
    fallback,
    elsewhere,
  };
}
