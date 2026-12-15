import { curateOpenRouter, liveCost, liveOpenRouterModels } from './openrouter-catalog.ts';

import type { ModelCost } from '@earendil-works/pi-ai';

import type { OpenRouterEntry, OpenRouterList, Tier, TieredChoice } from './openrouter-catalog.ts';

import type { OpenRouter } from './openrouter.ts';

import type { CatalogSlot, OpenRouterView, RankedChoice } from './openrouter-types.ts';

import { OPENROUTER, errorText } from './openrouter-identity.ts';

export function openRouterSlot(
  openRouter: Pick<OpenRouter, 'cache' | 'credentials'>,
  account: string,
): CatalogSlot | null {
  const slot = openRouter.cache.get(account);
  if (!slot) return null;
  if (slot.keyId !== openRouter.credentials.forAccount(account, OPENROUTER).credential?.keyId) {
    openRouter.cache.delete(account);
    return null;
  }
  return slot;
}

export async function openRouterFetchModels(
  openRouter: Pick<OpenRouter, 'request'>,
  key: string | null,
): Promise<OpenRouterEntry[]> {
  let response: Response;
  try {
    response = await openRouter.request('/models/user', key);
    if (response.status === 404) response = await openRouter.request('/models');
  } catch {
    throw new Error('Couldn’t reach OpenRouter to load models. Try again shortly.');
  }
  if (response.status === 401 || response.status === 403)
    throw new Error('OpenRouter no longer accepts your key. Replace it in Settings → Models.');
  if (!response.ok) throw new Error('OpenRouter didn’t return its model list. Try again shortly.');
  let body: { data?: unknown } | null;
  try {
    body = await response.json();
  } catch {
    throw new Error('OpenRouter returned a model list Botroom couldn’t read.');
  }
  if (!body || typeof body !== 'object' || !Array.isArray(body.data))
    throw new Error('OpenRouter returned a model list Botroom couldn’t read.');
  return body.data.slice(0, 5000);
}

export async function openRouterCatalog(
  openRouter: Pick<
    OpenRouter,
    | 'credentials'
    | 'cache'
    | 'slot'
    | 'now'
    | 'ttlMs'
    | 'refreshRankings'
    | 'fetchModels'
    | 'piCatalog'
    | 'rememberModels'
    | 'retryMs'
  >,
  account: string,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<OpenRouterList | null> {
  const held = openRouter.credentials.forAccount(account, OPENROUTER).credential;
  const keyId = held?.keyId;
  if (!keyId) {
    openRouter.cache.delete(account);
    return null;
  }
  let slot = openRouter.slot(account);
  if (slot?.inflight) return slot.inflight;
  if (slot?.list && !refresh && openRouter.now() - slot.fetched! < openRouter.ttlMs) {
    openRouter.refreshRankings(account, slot.list);
    return slot.list;
  }
  if (slot && !refresh && slot.retryAt! > openRouter.now()) {
    if (slot.list) return slot.list;
    throw new Error(slot.error!);
  }
  if (!slot) {
    slot = { keyId };
    openRouter.cache.set(account, slot);
  }
  const current = slot;
  current.inflight = (async () => {
    try {
      const entries = await openRouter.fetchModels(held.get());
      const piCatalog = openRouter.piCatalog();
      const list = curateOpenRouter(entries, piCatalog);
      const models = liveOpenRouterModels(entries, piCatalog);
      if (openRouter.cache.get(account) !== current) return list;
      Object.assign(current, {
        list,
        models,
        prices: new Map(
          entries
            .filter((e) => typeof e?.id === 'string')
            .map((e): [string, ModelCost | null] => [e.id, liveCost(e)]),
        ),
        slugs: new Map(
          entries
            .filter(
              (e) =>
                typeof e?.id === 'string' &&
                typeof e.canonical_slug === 'string' &&
                e.canonical_slug.length <= 200,
            )
            .map((e): [string, string] => [e.id, e.canonical_slug as string]),
        ),
        fetched: openRouter.now(),
        error: null,
        retryAt: 0,
      });
      openRouter.rememberModels(models);
      openRouter.refreshRankings(account, list);
      return list;
    } catch (error) {
      current.error = errorText(error);
      current.retryAt = openRouter.now() + openRouter.retryMs;
      if (current.list) return current.list;
      throw new Error(current.error);
    } finally {
      delete current.inflight;
    }
  })();
  return current.inflight;
}

export function openRouterRefreshRankings(
  openRouter: Pick<OpenRouter, 'credentials' | 'rankings'>,
  account: string,
  list: OpenRouterList,
): void {
  let key: string | null = null;
  try {
    key = openRouter.credentials.forAccount(account, OPENROUTER).credential?.get() ?? null;
  } catch {
    return;
  }
  void openRouter.rankings.refresh(key, [...list.curated, ...list.others]);
}

export function openRouterView(
  openRouter: Pick<OpenRouter, 'slot' | 'rankings'>,
  account: string,
): OpenRouterView | null {
  const list = openRouter.slot(account)?.list;
  if (!list) return null;
  const all = [...list.curated, ...list.others];
  const ranked = openRouter.rankings.rank(all);
  if (!ranked) return { ...list, ranking: 'curated' };
  const byId = new Map(all.map((model) => [model.id, model]));
  const withEvidence = (model: TieredChoice): RankedChoice => {
    const evidence = ranked.evidence.get(model.id);
    return evidence ? { ...model, ...evidence } : model;
  };
  const tiered = (ids: string[], tier: Tier) =>
    ids.map((id) => ({ ...withEvidence(byId.get(id)!), tier, family: null }));
  const curated = [...tiered(ranked.fast, 'fast'), ...tiered(ranked.strongest, 'strongest')];
  const taken = new Set(curated.map((model) => model.id));
  return {
    curated,
    others: all
      .filter((model) => !taken.has(model.id))
      .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
      .map((model) => ({ ...withEvidence(model), tier: null })),
    ranking: 'measured',
  };
}
