import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  Subscriptions,
  subscriptionChoices,
  subscriptionModels,
  createSubscriptionRuntime,
} from '../../server/models/subscriptions.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Context } from '@earendil-works/pi-ai';
import type { PiModel } from '../../server/models/index.ts';
import type { RefreshResult, SubscriptionRuntime } from '../../server/models/subscriptions.ts';

type Login = (...args: Parameters<SubscriptionRuntime['login']>) => Promise<unknown>;
type Prompt = Parameters<Parameters<Login>[2]['prompt']>[0];
type Started = { flow: { id: string; url?: string; prompt: { id: string } } };

const callback =
  'http://127.0.0.1:1455/auth/callback?code=one-use-code&state=correct-state&client_id=issued-client';
const authUrl = 'https://auth.openai.com/api/accounts/authorize?state=correct-state';
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture(
  t: TestContext,
  login: Login,
  options?: ConstructorParameters<typeof Subscriptions>[3],
) {
  const db = new DatabaseSync(':memory:');
  let refreshes = 0;
  const subscriptions = new Subscriptions(
    { login } as unknown as SubscriptionRuntime,
    db,
    (async () => {
      refreshes++;
    }) as unknown as () => Promise<RefreshResult>,
    options,
  );
  t.after(async () => {
    await subscriptions.close();
    db.close();
  });
  return { subscriptions, db, refreshes: () => refreshes };
}

test('ChatGPT sign-in uses only provider OAuth and never exposes credentials or callback values', async (t) => {
  const { subscriptions, refreshes, db } = fixture(
    t,
    async (provider, type, interaction, options) => {
      assert.equal(provider, 'openai');
      assert.equal(type, 'oauth');
      assert.equal(options!.agentName, 'Botroom');
      assert.equal(
        options!.getDeviceId!(),
        (db.prepare('SELECT deviceId FROM subscription_installation').get() as { deviceId: string })
          .deviceId,
      );
      interaction.notify({ type: 'auth_url', url: authUrl });
      const value = await interaction.prompt(fake<Prompt>({ type: 'manual_code' }));
      assert.equal(value, callback);
      return { access: 'SENTINEL_ACCESS_TOKEN', refresh: 'SENTINEL_REFRESH_TOKEN' };
    },
  );
  const { flow } = subscriptions.start() as Started;
  assert.equal(flow.url, authUrl);
  assert.equal(
    subscriptions.start().flow!.id,
    flow.id,
    'Double-click must not start a second login.',
  );
  assert.throws(
    () => subscriptions.respond({ id: 'stale', promptId: flow.prompt.id, value: callback }),
    /no longer active/,
  );
  assert.throws(
    () =>
      subscriptions.respond({
        id: flow.id,
        promptId: flow.prompt.id,
        value: 'a-password-or-api-key',
      }),
    /full callback/,
  );
  assert.throws(
    () =>
      subscriptions.respond({
        id: flow.id,
        promptId: flow.prompt.id,
        value: callback.replace('127.0.0.1', 'attacker.example'),
      }),
    /Expected/,
  );
  subscriptions.respond({ id: flow.id, promptId: flow.prompt.id, value: callback });
  assert.throws(
    () => subscriptions.respond({ id: flow.id, promptId: flow.prompt.id, value: callback }),
    /no longer active/,
  );
  await subscriptions.flow!.done;
  assert.equal(subscriptions.status().flow!.status, 'completed');
  assert.equal(refreshes(), 1);
  assert.doesNotMatch(
    JSON.stringify(subscriptions.status()),
    /SENTINEL|one-use-code|correct-state|issued-client/,
  );
  assert.equal(subscriptions.status().flow!.prompt, undefined);
});

test('cancellation and expiry abort pending login, clear prompts and permit a fresh attempt only after cleanup', async (t) => {
  let calls = 0;
  const { subscriptions } = fixture(
    t,
    async (_provider, _type, interaction) => {
      calls++;
      await interaction.prompt(fake<Prompt>({ type: 'manual_code' }));
    },
    { timeoutMs: 15 },
  );
  const first = subscriptions.start().flow!;
  subscriptions.cancel(first.id);
  assert.equal(
    subscriptions.start().flow!.id,
    first.id,
    'Previous callback listener must finish closing before another login.',
  );
  await subscriptions.flow!.done;
  assert.equal(subscriptions.status().flow!.status, 'cancelled');
  assert.equal(subscriptions.status().flow!.prompt, undefined);
  const second = subscriptions.start().flow!;
  assert.notEqual(second.id, first.id);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await subscriptions.flow!.done;
  assert.equal(subscriptions.status().flow!.status, 'expired');
  assert.equal(calls, 2);
});

test('untrusted provider events, prompts and errors cannot leak tokens or offer arbitrary login links', async (t) => {
  for (const login of [
    async (_p, _t, interaction) =>
      interaction.notify({ type: 'auth_url', url: 'https://attacker.example/SENTINEL_TOKEN' }),
    async (_p, _t, interaction) =>
      interaction.prompt(fake<Prompt>({ type: 'secret', message: 'Paste SENTINEL_TOKEN' })),
    async () => {
      throw new Error('Provider response includes SENTINEL_TOKEN');
    },
  ] as Login[]) {
    const { subscriptions } = fixture(t, login);
    subscriptions.start();
    await subscriptions.flow!.done;
    assert.equal(subscriptions.status().flow!.status, 'failed');
    assert.doesNotMatch(
      JSON.stringify(subscriptions.status()),
      /SENTINEL|attacker.example|"url"|"prompt"/,
    );
  }
});

test('subscription model discovery rejects API resolutions and Claude tokens outside its installed CLI', async () => {
  let expired = false;
  const models = fake<SubscriptionRuntime>({
    getModels: () =>
      ['openai', 'openai-codex', 'anthropic', 'custom-claude-oauth'].map((provider) => ({
        provider,
        id: 'model',
        name: provider,
      })),
    isUsingSubscription: () => true,
    getAuth: async (provider) => {
      assert.ok(
        ['openai', 'openai-codex'].includes(provider as string),
        'Must not inspect Claude credentials, including arbitrary provider aliases.',
      );
      if (expired && provider === 'openai') throw new Error('Refresh failed');
      return {
        source: provider === 'openai-codex' ? 'OPENAI_API_KEY' : 'OAuth',
        auth: { apiKey: 'SENTINEL' },
      };
    },
  });
  assert.deepEqual(await subscriptionChoices(models), [
    { provider: 'openai', id: 'model', name: 'openai', input: [] },
  ]);
  expired = true;
  assert.deepEqual(await subscriptionChoices(models), []);
  await tick();
});

test('actual inference rejects direct Claude subscription use, revoked logins and API fallback even for stale persisted models', async () => {
  let generated = 0;
  let authReads = 0;
  let revoked = false;
  const models = fake<SubscriptionRuntime>({
    isUsingSubscription: () => true,
    getAuth: async () => {
      authReads++;
      if (revoked) throw new Error('SENTINEL_OAUTH_RESPONSE');
      return { source: 'OPENAI_API_KEY' };
    },
    streamSimple: () => {
      generated++;
      throw new Error('Must never reach provider');
    },
  });
  const guarded = subscriptionModels(models);
  const claude = await guarded
    .streamSimple(
      fake<PiModel>({ provider: 'anthropic', id: 'claude', api: 'anthropic-messages' }),
      fake<Context>({}),
    )
    .result();
  assert.equal(claude.stopReason, 'error');
  assert.match(claude.errorMessage!, /Direct Claude subscription inference is disabled/);
  assert.equal(authReads, 0, 'Never inspect or reuse Claude subscription credentials.');
  const alias = await guarded
    .streamSimple(
      fake<PiModel>({ provider: 'custom-claude-oauth', id: 'claude', api: 'anthropic-messages' }),
      fake<Context>({}),
    )
    .result();
  assert.equal(alias.stopReason, 'error');
  assert.equal(
    authReads,
    0,
    'An arbitrary provider alias cannot bypass the reasoning-provider allowlist.',
  );
  const openai = fake<PiModel>({ provider: 'openai', id: 'test', api: 'openai-responses' });
  const paid = await guarded.streamSimple(openai, fake<Context>({})).result();
  assert.equal(paid.stopReason, 'error');
  assert.match(paid.errorMessage!, /No API-key fallback/);
  revoked = true;
  const expired = await guarded.streamSimple(openai, fake<Context>({})).result();
  assert.equal(expired.stopReason, 'error');
  assert.doesNotMatch(expired.errorMessage!, /SENTINEL/);
  assert.equal(generated, 0);
});

test('a subscription replaced by an API key between preflight and lazy request preparation never bills the API', async () => {
  let authReads = 0;
  let requests = 0;
  const models = {
    isUsingSubscription: () => true,
    getAuth: async () => ({
      source: ++authReads === 1 ? 'OAuth' : 'OPENAI_API_KEY',
      auth: { apiKey: 'SENTINEL_TOKEN' },
    }),
    async *streamSimple(this: SubscriptionRuntime, model: PiModel) {
      await this.getAuth(model);
      requests++;
      yield { type: 'done', reason: 'stop', message: { stopReason: 'stop' } };
    },
  } as unknown as SubscriptionRuntime;
  const result = await subscriptionModels(models)
    .streamSimple(
      fake<PiModel>({ provider: 'openai', id: 'test', api: 'openai-responses' }),
      fake<Context>({}),
    )
    .result();
  assert.equal(result.stopReason, 'error');
  assert.match(result.errorMessage!, /No API-key fallback/);
  assert.equal(authReads, 2);
  assert.equal(requests, 0);
  assert.doesNotMatch(JSON.stringify(result), /SENTINEL/);
});

test('real Pi initialization never resolves or refreshes stored Claude OAuth credentials', async () => {
  const reads: string[] = [];
  const modified: string[] = [];
  const credentials = fake<
    NonNullable<NonNullable<Parameters<typeof createSubscriptionRuntime>[0]>['credentials']>
  >({
    list: async () => [
      { providerId: 'openai', type: 'oauth' },
      { providerId: 'anthropic', type: 'oauth' },
    ],
    read: async (provider) => {
      reads.push(provider);
      assert.ok(
        ['openai', 'openai-codex'].includes(provider),
        'Do not even probe unsupported stored provider credentials.',
      );
      return provider === 'openai'
        ? {
            type: 'oauth',
            access: 'SYNTHETIC_ACCESS',
            refresh: 'SYNTHETIC_REFRESH',
            expires: Date.now() + 3600000,
          }
        : undefined;
    },
    modify: async (provider) => {
      modified.push(provider);
      throw new Error('No credential write or token refresh expected');
    },
    delete: async () => {
      throw new Error('No credential removal expected');
    },
  });
  const models = await createSubscriptionRuntime({ credentials, modelsPath: null });
  assert.ok(models.isUsingSubscription('openai'));
  assert.equal(models.isUsingSubscription('anthropic'), false);
  assert.ok(reads.length > 0);
  assert.ok(reads.every((id) => ['openai', 'openai-codex'].includes(id)));
  assert.deepEqual(modified, []);
});

test('a saved credential is never cancelled, whether Cancel wins the race or arrives while it finishes', async (t) => {
  let saved!: (value: unknown) => void;
  const { subscriptions, refreshes } = fixture(
    t,
    () =>
      new Promise((resolve) => {
        saved = resolve;
      }),
  );
  const { flow } = subscriptions.start();
  subscriptions.cancel(flow!.id);
  saved({ access: 'SENTINEL_ALREADY_COMMITTED' });
  await subscriptions.flow!.done;
  assert.equal(refreshes(), 1);
  assert.equal(subscriptions.status().flow!.status, 'completed');
  assert.doesNotMatch(JSON.stringify(subscriptions.status()), /SENTINEL/);
  let finish!: (value?: unknown) => void;
  const { subscriptions: finishing } = fixture(t, async () => ({ access: 'SENTINEL' }));
  finishing.refresh = () =>
    new Promise((resolve) => {
      finish = resolve as (value?: unknown) => void;
    });
  const started = finishing.start();
  await tick();
  assert.equal(finishing.status().flow!.status, 'finishing');
  assert.equal(
    finishing.cancel(started.flow!.id).flow!.status,
    'finishing',
    'a saved credential is never cancelled',
  );
  finish();
  await finishing.flow!.done;
  assert.equal(finishing.status().flow!.status, 'completed');
});
