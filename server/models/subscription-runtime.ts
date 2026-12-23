import { createHash } from 'node:crypto';

import { join } from 'node:path';

import { lazyStream } from '@earendil-works/pi-ai';

import { ModelRuntime } from '@earendil-works/pi-coding-agent';

import { classifyModelFailure } from './model-fallback.ts';

import { OPENROUTER } from './openrouter.ts';

import { fetchLiveOpenAIModels } from './subscription-live-models.ts';

import type { SubscriptionFetch } from './subscription-live-models.ts';

import type { AuthResult, Context } from '@earendil-works/pi-ai';

import type { CreateModelRuntimeOptions } from '@earendil-works/pi-coding-agent';

import type { FailureVerdict } from './model-fallback.ts';

import type { ModelCallOptions, PiModel } from './model-ref.ts';

import type { SubscriptionRuntime, SubscriptionChoice } from './subscription-types.ts';

export const REASONING_PROVIDER_IDS: readonly string[] = Object.freeze(['openai', 'openai-codex']);

export const REASONING_PROVIDERS = new Set(REASONING_PROVIDER_IDS);

export async function createSubscriptionRuntime(
  options: CreateModelRuntimeOptions = {},
): Promise<ModelRuntime> {
  const models = await ModelRuntime.create({
    ...options,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  await models.refresh({ allowNetwork: false, providers: REASONING_PROVIDER_IDS });
  return models;
}

export function subscriptionModels<Models extends SubscriptionRuntime>(models: Models): Models {
  const resolveAuth = models.getAuth.bind(models);
  models.getAuth = async (providerOrModel, options) => {
    const provider =
      typeof providerOrModel === 'string' ? providerOrModel : providerOrModel.provider;
    if (provider === 'anthropic')
      throw new Error(
        'Use installed Claude Code as a worker tool. Direct Claude subscription inference is disabled.',
      );
    if (provider === OPENROUTER) {
      if (typeof options?.apiKey !== 'string' || !options.apiKey)
        throw new Error(
          'OpenRouter runs only with the requesting account’s own key. No other credential was used.',
        );
      return { source: 'account-key', auth: { apiKey: options.apiKey } };
    }
    if (!REASONING_PROVIDERS.has(provider))
      throw new Error(
        'This MVP supports ChatGPT-backed bot reasoning and explicit OpenRouter models only. Installed agents are separate worker tools.',
      );
    const { apiKey: _apiKey, env: _env, ...subscriptionOptions } = options || {};
    let auth: AuthResult | undefined, resolutionFailure: FailureVerdict | undefined;
    try {
      if (models.isUsingSubscription(provider))
        auth = await resolveAuth(providerOrModel, subscriptionOptions);
    } catch (error) {
      resolutionFailure = classifyModelFailure({
        stopReason: 'error',
        errorMessage: error instanceof Error ? error.message : '',
      });
    }
    if (options?.signal?.aborted) throw new DOMException('Request cancelled.', 'AbortError');
    if (resolutionFailure && resolutionFailure.kind !== 'authentication')
      throw new Error(
        'ChatGPT sign-in could not be checked: the provider service is temporarily unavailable. No API-key fallback was used.',
      );
    if (auth?.source !== 'OAuth') throw new Error(OWN_SIGN_IN);
    return auth;
  };
  const streamSimple = (model: PiModel, context: Context, options?: ModelCallOptions) =>
    lazyStream(model, async () => {
      await models.getAuth(model, {
        signal: options?.signal,
        ...(model.provider === OPENROUTER ? { apiKey: options?.apiKey } : {}),
      });
      return models.streamSimple(model, context, options);
    });
  return new Proxy(models, {
    get(target, key) {
      if (key === 'streamSimple') return streamSimple;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export type SubscriptionChoicesOptions = {
  fetch?: SubscriptionFetch | null;
  timeoutMs?: number;
  cached?: () => readonly PiModel[];
  onLive?: (models: readonly PiModel[]) => void;
  onRejected?: (provider: string) => void;
};

const signInRejected = (error: unknown) =>
  classifyModelFailure({
    stopReason: 'error',
    errorMessage: error instanceof Error ? error.message : '',
  }).kind === 'authentication';

const toSubscriptionChoice = (model: PiModel): SubscriptionChoice => ({
  provider: model.provider,
  id: model.id,
  name: model.name,
  input: (model.input || []).filter((value) => ['text', 'image'].includes(value)),
  ...(Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0
    ? { contextWindow: model.contextWindow }
    : {}),
});

export async function subscriptionChoices(
  models: SubscriptionRuntime,
  options: SubscriptionChoicesOptions = {},
): Promise<SubscriptionChoice[]> {
  const subscriptions = models
    .getModels()
    .filter((m) => REASONING_PROVIDERS.has(m.provider) && models.isUsingSubscription(m.provider));
  const providers = [...new Set(subscriptions.map((m) => m.provider))];
  const checks = await Promise.allSettled(providers.map((provider) => models.getAuth(provider)));
  const readyAuth = new Map<string, AuthResult>();
  const offered = new Set<string>();
  for (let i = 0; i < providers.length; i++) {
    const check = checks[i]!,
      provider = providers[i]!;
    if (check.status === 'fulfilled') {
      if (check.value?.source !== 'OAuth') continue;
      readyAuth.set(provider, check.value);
      offered.add(provider);
    } else if (signInRejected(check.reason)) options.onRejected?.(provider);
    else offered.add(provider);
  }
  const base = subscriptions.filter((m) => offered.has(m.provider));
  const seen = new Set(base.map((m) => `${m.provider}\u0000${m.id}`));
  const extra: PiModel[] = [];
  if (offered.has('openai')) {
    const token = readyAuth.get('openai')?.auth?.apiKey;
    const fetched =
      options.fetch && typeof token === 'string' && token
        ? await fetchLiveOpenAIModels(token, {
            fetch: options.fetch,
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
          })
        : null;
    const discovered = fetched ?? (options.cached ? options.cached() : []);
    const added = discovered.filter(
      (model) => model.provider === 'openai' && !seen.has(`${model.provider}\u0000${model.id}`),
    );
    if (fetched !== null && added.length) options.onLive?.(added);
    for (const model of added) {
      seen.add(`${model.provider}\u0000${model.id}`);
      extra.push(model);
    }
  }
  return [...base, ...extra].map(toSubscriptionChoice);
}

export const OWN_SIGN_IN =
  'Sign in to your own ChatGPT in Settings › Models. No one else’s sign-in was used. No API-key fallback was used.';

export function subscriptionAuthPath(
  directory: string,
  account: string,
  ownerPath: string | undefined,
  owner: string,
): string | undefined {
  if (account === owner) return ownerPath;
  return join(
    directory,
    'subscriptions',
    createHash('sha256').update(String(account)).digest('hex').slice(0, 32),
    'auth.json',
  );
}
