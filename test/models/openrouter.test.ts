import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { OpenRouter, CAP_REACHED, estimateMicros } from '../../server/models/openrouter.ts';
import {
  curateOpenRouter,
  openRouterModelFromEntry,
} from '../../server/models/openrouter-catalog.ts';
import type { OpenRouterEntry } from '../../server/models/openrouter-catalog.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { subscriptionModels } from '../../server/models/subscriptions.ts';
import { KEY_A, fakeOpenRouter } from '../support/openrouter-fixture.ts';
import { fake } from '../support/fake.ts';
import type { Context } from '@earendil-works/pi-ai';

type Overrides = Parameters<ReturnType<typeof createModels>['getAuth']>[1];

const piModels = () => {
  const m = createModels();
  m.setProvider(openrouterProvider());
  return m;
};

function service(
  options: NonNullable<Parameters<typeof fakeOpenRouter>[0]> & { now?: number } = {},
) {
  const db = new DatabaseSync(':memory:');
  const now = options.now ?? Date.UTC(2026, 10, 4, 12);
  const costs = new Costs(db, { now: () => now });
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  const remote = fakeOpenRouter(options);
  const models = piModels();
  const openrouter = new OpenRouter({
    db,
    keys,
    costs,
    catalog: () => models.getModels('openrouter'),
    fetch: remote.fetch,
    now: () => now,
  });
  return { costs, keys, remote, models, openrouter };
}

test('a key is checked with OpenRouter before it is saved; bad input never reaches the network', async () => {
  const { openrouter, remote, keys } = service();
  for (const bad of [{ key: KEY_A }, 'sk-ant-xyz', `${KEY_A}\nextra`]) {
    await assert.rejects(openrouter.addKey('owner', bad), /OpenRouter API key/);
  }
  assert.equal(remote.calls.length, 0);
  await assert.rejects(
    openrouter.addKey('owner', ['sk', 'or', 'v1', 'c'.repeat(32)].join('-')),
    (error: Error) => /didn’t accept/.test(error.message) && !error.message.includes('cccc'),
  );
  assert.equal(keys.status('owner', 'openrouter').connected, false);
  const status = await openrouter.addKey('owner', `  ${KEY_A}  `);
  assert.deepEqual([status.connected, status.last4], [true, 'aaaa']);
  assert.deepEqual(remote.calls.at(-1), { path: '/key', auth: KEY_A });
  assert.equal(JSON.stringify(status).includes(KEY_A), false);
  const offline = service();
  offline.openrouter.fetchImpl = async () => {
    throw new Error(`socket ${KEY_A}`);
  };
  await assert.rejects(
    offline.openrouter.addKey('owner', KEY_A),
    (error: Error) => /Couldn’t reach/.test(error.message) && !error.message.includes(KEY_A),
  );
});

test('a monthly limit that is not a positive finite number is refused, so the cap cannot be switched off by bad input', () => {
  const { openrouter } = service();
  for (const value of [0, NaN, Infinity, '5'])
    assert.throws(() => openrouter.setCap('owner', value), /monthly limit/);
  assert.equal(openrouter.setCap('owner', 12.5).monthlyCapMicros, 12_500_000);
  assert.equal(openrouter.setCap('owner', null).monthlyCapMicros, null);
});

test('two paid requests at the cap edge cannot both pass: the first reserves its estimate', async () => {
  const { openrouter, costs, models } = service();
  await openrouter.addKey('owner', KEY_A);
  await openrouter.catalog('owner');
  const model = models.getModel('openrouter', 'anthropic/claude-opus-5.5')!;
  const context = fake<Context>({
    systemPrompt: 'Be brief.',
    messages: [{ role: 'user', content: 'x'.repeat(4000) }],
  });
  const estimate = estimateMicros(
    fake<Parameters<typeof estimateMicros>[0]>({ ...model, cost: { input: 4, output: 20 } }),
    context,
  );
  assert.ok(estimate > 0);
  costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: 'openrouter/x',
    quantity: {},
    amountMicros: 1_000_000,
    pricing: 'metered',
  });
  openrouter.setCap('owner', (1_000_000 + estimate * 1.5) / 1_000_000);
  const first = openrouter.begin({ account: 'owner', model, context });
  assert.equal(first.apiKey, KEY_A);
  assert.deepEqual(
    first.model.cost,
    { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    'priced at OpenRouter’s live rate',
  );
  assert.throws(
    () => openrouter.begin({ account: 'owner', model, context }),
    new RegExp(CAP_REACHED.slice(0, 30)),
  );
  openrouter.release(first.reservation);
  openrouter.release(openrouter.begin({ account: 'owner', model, context }).reservation);
});

test('the provider gate lets OpenRouter through only with a per-request key, and never hands a key to a subscription', async () => {
  const models = createModels() as ReturnType<typeof createModels> & {
    isUsingSubscription: (provider: string) => boolean;
  };
  models.setProvider(openaiProvider());
  models.setProvider(openrouterProvider());
  const seen: Overrides[] = [];
  models.isUsingSubscription = (provider: string) => provider === 'openai';
  models.getAuth = async (provider: unknown, options?: Overrides) => {
    seen.push(options);
    return { source: 'OAuth', auth: { apiKey: 'oauth-token' } };
  };
  subscriptionModels(models);
  const router = models.getModel('openrouter', 'anthropic/claude-haiku-5.5')!;
  await assert.rejects(models.getAuth(router, {}), /requesting account’s own key/);
  process.env.OPENROUTER_API_KEY = 'sk-or-env-key-should-never-be-used';
  try {
    await assert.rejects(models.getAuth(router), /own key/);
  } finally {
    delete process.env.OPENROUTER_API_KEY;
  }
  assert.deepEqual(await models.getAuth(router, { apiKey: KEY_A }), {
    source: 'account-key',
    auth: { apiKey: KEY_A },
  });
  const auth = await models.getAuth('openai', {
    apiKey: 'sk-sneaky',
    env: { OPENAI_API_KEY: 'x' },
  });
  assert.equal(auth!.auth.apiKey, 'oauth-token');
  assert.equal(seen.at(-1)!.apiKey, undefined);
  assert.equal(seen.at(-1)!.env, undefined);
});

test('live OpenRouter chat+tools models absent from pi’s static catalog are curated, synthesized, and survive restart; non-chat entries are skipped', async () => {
  const neonEntry: OpenRouterEntry = {
    id: 'google/gemini-99-neon',
    name: 'Google: Gemini 99 Neon',
    canonical_slug: 'google/gemini-99-neon-20261118',
    created: 1795006977,
    context_length: 1048576,
    top_provider: { context_length: 1048576, max_completion_tokens: 943718 },
    pricing: {
      prompt: '0.000003',
      completion: '0.000015',
      input_cache_read: '0.00000015',
      input_cache_write: '0.0000000833333333333333',
    },
    architecture: {
      input_modalities: ['audio', 'file', 'image', 'text', 'video'],
      output_modalities: ['text'],
    },
    supported_parameters: ['tools', 'reasoning', 'reasoning_effort', 'max_tokens'],
    endpoints: ['/api/v1/chat/completions', '/api/v1/responses'],
    reasoning: {
      mandatory: true,
      supported_efforts: ['xhigh', 'high', 'medium', 'low'],
    },
  };
  const rejected: OpenRouterEntry[] = [
    {
      id: 'google/gemini-99-neon:batch',
      name: 'Google: Gemini 99 Neon (batch)',
      context_length: 1048576,
      supported_parameters: ['tools'],
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    },
    {
      id: 'google/gemini-4-image-only',
      name: 'Google: Gemini 4 Image',
      context_length: 1048576,
      supported_parameters: ['tools'],
      architecture: { input_modalities: ['text'], output_modalities: ['image', 'text'] },
    },
    {
      id: 'google/gemini-4-no-tools',
      name: 'Google: Gemini 4 No Tools',
      context_length: 1048576,
      supported_parameters: ['max_tokens'],
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    },
    {
      id: 'openai/audio-live',
      name: 'OpenAI: Audio Live',
      context_length: 128000,
      supported_parameters: ['tools'],
      architecture: { input_modalities: ['text'], output_modalities: ['text', 'audio'] },
    },
    {
      id: 'vendor/embeddings-v1',
      name: 'Vendor: Embeddings',
      context_length: 8192,
      supported_parameters: ['tools'],
      endpoints: ['/api/v1/embeddings'],
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    },
  ];
  for (const entry of rejected) assert.equal(openRouterModelFromEntry(entry), null, entry.id);

  const models = piModels();
  assert.equal(models.getModel('openrouter', neonEntry.id), undefined);
  const list = curateOpenRouter([neonEntry, ...rejected], models.getModels('openrouter'));
  const gemini = list.curated.find((item) => item.family === 'Gemini');
  assert.equal(gemini?.id, 'google/gemini-99-neon');
  assert.equal(gemini?.tier, 'strongest');
  assert.deepEqual(gemini?.input, ['text', 'image']);
  assert.deepEqual(gemini?.price, { input: 3, output: 15, cacheRead: 0.15 });
  assert.equal(list.others.length, 0);

  const db = new DatabaseSync(':memory:');
  const now = Date.UTC(2026, 11, 8, 12);
  const costs = new Costs(db, { now: () => now });
  const keys = new ProviderKeys(db, 'test-secret-that-is-long-enough-1234');
  const remote = fakeOpenRouter({ data: [neonEntry, ...rejected] });
  const first = new OpenRouter({
    db,
    keys,
    costs,
    catalog: () => models.getModels('openrouter'),
    fetch: remote.fetch,
    now: () => now,
  });
  await first.addKey('owner', KEY_A);
  await first.catalog('owner');

  const resolved = first.resolverModel('google/gemini-99-neon', 'owner');
  assert.ok(resolved);
  assert.equal(resolved.api, 'openai-completions');
  assert.equal(resolved.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(resolved.reasoning, true);
  assert.equal(resolved.thinkingLevelMap?.off, null);
  assert.equal(resolved.thinkingLevelMap?.medium, 'medium');
  assert.equal(resolved.thinkingLevelMap?.xhigh, 'xhigh');
  assert.deepEqual(resolved.input, ['text', 'image']);
  assert.equal(resolved.contextWindow, 1048576);
  assert.equal(resolved.maxTokens, 943718);

  const restarted = new OpenRouter({
    db,
    keys,
    costs,
    catalog: () => models.getModels('openrouter'),
    fetch: remote.fetch,
    now: () => now,
  });
  const persisted = restarted.resolverModel('google/gemini-99-neon');
  assert.equal(persisted?.id, 'google/gemini-99-neon');
  assert.equal(persisted?.contextWindow, 1048576);
  assert.equal(persisted?.thinkingLevelMap?.off, null);
});
