import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  sameModelRoutes,
  OPENROUTER,
  createSubscriptionRuntime,
  subscriptionChoices,
  subscriptionModels,
} from '../../server/models/index.ts';
import type { CreateModelRuntimeOptions } from '@earendil-works/pi-coding-agent';
import type { Context } from '@earendil-works/pi-ai';
import type {
  ModelCallOptions,
  ModelSet,
  PiModel,
  SubscriptionRuntime,
} from '../../server/models/index.ts';
import type { CassetteModel } from './cassette.ts';

export type OpenRouterListing = { id: string; name?: unknown; canonical_slug?: unknown };
type RecordingSelection = {
  provider: string;
  id: string;
  authPath: string;
  via: string | null;
  apiKey: string | null | undefined;
  maxTokens: number;
};
type Dependencies = {
  createPaidRuntime: (options: CreateModelRuntimeOptions) => Promise<SubscriptionRuntime>;
  createPrimaryRuntime: (options: CreateModelRuntimeOptions) => Promise<SubscriptionRuntime>;
  publicModels: Pick<ModelSet, 'getModel'>;
  listOpenRouter: (apiKey: string) => Promise<OpenRouterListing[]>;
};

const publicModels = createModels();
publicModels.setProvider(openaiProvider());
publicModels.setProvider(openaiCodexProvider());
const CONTRACT_FIELDS = [
  'provider',
  'id',
  'name',
  'api',
  'reasoning',
  'input',
  'contextWindow',
  'maxTokens',
  'cost',
  'compat',
  'thinkingLevelMap',
  'type',
  'baseUrl',
  'headers',
] as const;
const contract = (model: PiModel) =>
  Object.fromEntries(CONTRACT_FIELDS.map((field) => [field, model[field]]));

async function listOpenRouter(apiKey: string): Promise<OpenRouterListing[]> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`OpenRouter's model list answered ${response.status}.`);
    return (
      z
        .object({
          data: z
            .array(
              z.object({
                id: z.string(),
                name: z.unknown().optional(),
                canonical_slug: z.unknown().optional(),
              }),
            )
            .optional(),
        })
        .parse(await response.json()).data ?? []
    );
  } catch (error) {
    throw new Error(
      `OpenRouter's model list could not be read: ${error instanceof Error ? error.message : String(error)}. Nothing was recorded.`,
    );
  }
}

export async function recordingTransport(
  selection: RecordingSelection,
  dependencies: Dependencies = {
    createPaidRuntime: ModelRuntime.create,
    createPrimaryRuntime: createSubscriptionRuntime,
    publicModels,
    listOpenRouter,
  },
): Promise<{ models: ModelSet; modelChoice: CassetteModel; via: string | null }> {
  const { provider, id, authPath, via, apiKey, maxTokens } = selection;
  if (via && via !== OPENROUTER) throw new Error(`BOTROOM_REPLAY_VIA takes only ${OPENROUTER}.`);
  if (!via) {
    const raw = await dependencies.createPrimaryRuntime({ authPath });
    const choice = (await subscriptionChoices(raw)).find(
      (m) => m.provider === provider && m.id === id,
    );
    if (!choice)
      throw new Error(
        `${provider}/${id} is not available to this sign-in. Set BOTROOM_REPLAY_MODEL to a provider/id it offers.`,
      );
    return {
      models: subscriptionModels(raw),
      modelChoice: { provider: choice.provider, id: choice.id, name: choice.name },
      via: null,
    };
  }
  if (!apiKey) throw new Error('Recording via OpenRouter needs your account key.');
  const raw = await dependencies.createPaidRuntime({
    authPath,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  const source = dependencies.publicModels.getModel(provider, id);
  const configured = raw.getModel(provider, id);
  if (!source || source.provider !== provider || source.id !== id || !source.name.trim())
    throw new Error(`No exact public source model ${provider}/${id}. Nothing was recorded.`);
  if (!configured || !isDeepStrictEqual(contract(source), contract(configured)))
    throw new Error(
      `The configured source contract differs from public ${provider}/${id}. Nothing was recorded.`,
    );
  const modelChoice = { provider: source.provider, id: source.id, name: source.name };
  const candidates = (await dependencies.listOpenRouter(apiKey)).map((m) => ({
    provider: OPENROUTER,
    id: m.id,
    name: m.name,
    canonicalSlug: m.canonical_slug,
    payPerUse: true,
  }));
  if (
    candidates.some(
      (m) =>
        sameModelRoutes(modelChoice, [m]).length > 0 &&
        (typeof m.name !== 'string' || !/[a-z0-9]/i.test(m.name.replace(/^[^:]+: /, ''))),
    )
  )
    throw new Error('OpenRouter returned a twin without a display name. Nothing was recorded.');
  const [route] = sameModelRoutes(modelChoice, candidates);
  const target = route && raw.getModel(OPENROUTER, route.model);
  if (!target || target.provider !== OPENROUTER || target.id !== route?.model)
    throw new Error(
      `OpenRouter offers no confirmed twin of ${provider}/${id}. Nothing was recorded.`,
    );
  const guarded = subscriptionModels(raw);
  const streamSimple = (_model: PiModel, context: Context, options?: ModelCallOptions) =>
    guarded.streamSimple(target, context, {
      ...options,
      apiKey,
      maxTokens: Math.min(options?.maxTokens ?? target.maxTokens ?? maxTokens, maxTokens),
    });
  const models = new Proxy(guarded, {
    get(t, key) {
      return key === 'streamSimple' ? streamSimple : Reflect.get(t, key, t);
    },
  });
  return { models, modelChoice, via: `${OPENROUTER}/${target.id}` };
}
