import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { DatabaseSync } from 'node:sqlite';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { Credentials, FALLS_BACK } from '../../server/vault/credentials.ts';
import { HOUSEHOLD_OWNER, SELF } from '../../server/access/index.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { HomeAssistant } from '../../server/tools/home-assistant.ts';
import { fakeOpenRouter, KEY_A, KEY_B } from '../support/openrouter-fixture.ts';
import { v1 } from '../support/v1-data.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';
import type { SubscriptionChoice } from '../../server/models/index.ts';

type Call = { signIn: string; provider: string; apiKey: string | undefined; input: string };

const B = 'account:b-account';
const SONNET = 'anthropic/claude-sonnet-5.5';
const SOL: SubscriptionChoice = {
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text'],
};
const SECRET = 'test-secret-that-is-long-enough-1234';

function scripted(name: string, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    const stream = createAssistantMessageEventStream();
    const last = context.messages.findLast((x) => x.role === 'user')?.content;
    const input = typeof last === 'string' ? last : JSON.stringify(last);
    calls.push({ signIn: name, provider: model.provider, apiKey: options.apiKey, input });
    const usage = {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.00035 },
    };
    queueMicrotask(() => {
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: Date.now(),
        usage,
        content: [{ type: 'text', text: 'Done.' }],
        stopReason: 'stop',
      };
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function household(t: TestContext, { signedIn = ['owner'] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-household-keys-'));
  const calls: Call[] = [],
    who = new Set(signedIn);
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const remote = fakeOpenRouter();
  const runtime = await createRuntime(dir, {
    keySecret: SECRET,
    openrouter: { fetch: remote.fetch },
    subscriptionAccount: (name) => ({
      models: scripted(name, calls),
      choices: () => (who.has(name) ? [SOL] : []),
    }),
  });
  for (const name of signedIn) await runtime.subscriptions.load(name);
  await runtime.subscriptions.load(B);
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
    people: () => [
      { key: 'owner', name: 'BK' },
      { key: B, name: 'Partner' },
    ],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    Object.assign(console, original);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (id: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': id },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    get: async (path: string) =>
      v1(path, await (await fetch(url + path, { headers: { 'x-test-account': id } })).json()),
  });
  const sharedChat = async (bot: { id: string }) => {
    runtime.store.db
      .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
      .run(bot.id, B, 'owner', Date.now());
    return runtime.createChat(bot.id, '', null, B);
  };
  const send = async (account: string, chatId: string, text: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  return { runtime, calls, who, owner: as('bk'), partner: as('b-account'), sharedChat, send };
}

test('K1 OpenRouter: the owner’s key serves a member with none, their own wins once added, and the owner’s switch returns them to the set-up path', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  const bot = h.runtime.createBot({ name: 'Helper' });
  assert.equal(
    (
      await h.owner.post('/api/v1/preferences/change', {
        botId: bot.id,
        setting: 'model',
        value: { provider: 'openrouter', model: SONNET },
      })
    ).status,
    200,
  );
  const chat = await h.sharedChat(bot);
  const router = () => h.calls.filter((c) => c.provider === 'openrouter');

  const before = await h.partner.get('/api/v1/providers/openrouter');
  assert.deepEqual(
    [before.connected, before.usingHouseholdKey, before.last4],
    [false, true, undefined],
  );
  assert.equal((await h.owner.get('/api/v1/providers/openrouter')).householdCanUse, true);

  await h.send(B, chat.id, 'first from B');
  assert.equal(router().at(-1)!.apiKey, KEY_A, 'a member with no key runs on the owner’s');
  const viaOwner = h.runtime.store.db
    .prepare("SELECT account, meta FROM cost_events WHERE source='openrouter' AND account=?")
    .all(B);
  assert.deepEqual(
    viaOwner.map((r) => [r.account, JSON.parse(r.meta as string).via]),
    [[B, 'owner']],
    'the call is the member’s cost, marked via owner',
  );

  const usage = await h.owner.get('/api/v1/usage');
  assert.deepEqual(
    usage.householdUse.map(
      ({ account, name, source, calls, amountMicros }: Record<string, unknown>) => ({
        account,
        name,
        source,
        calls,
        amountMicros,
      }),
    ),
    [{ account: B, name: 'Partner', source: 'openrouter', calls: 1, amountMicros: 350 }],
  );
  assert.deepEqual(
    (await h.partner.get('/api/v1/usage')).householdUse,
    [],
    'a member’s view lists nothing of the sort',
  );

  h.runtime.openrouter.setCap('owner', 0.01);
  assert.equal(h.runtime.openrouter.spend('owner').amountMicros, 350);
  h.runtime.store.db
    .prepare(
      "INSERT INTO cost_events (id,at,account,botId,chatId,runId,source,kind,resource,quantity,amountMicros,currency,pricing,meta) SELECT ?,at,account,botId,chatId,runId,source,kind,resource,quantity,9700,currency,pricing,meta FROM cost_events WHERE account=? AND source='openrouter'",
    )
    .run(randomUUID(), B);
  const sent = router().length;
  await assert.rejects(h.send(B, chat.id, 'over the owner’s limit'), /owner’s monthly limit/);
  assert.equal(router().length, sent, 'nothing was sent');
  h.runtime.openrouter.setCap('owner', null);

  assert.equal(
    (await h.partner.post('/api/v1/providers/openrouter/key/remove', {})).body.usingHouseholdKey,
    true,
  );
  assert.equal((await h.owner.get('/api/v1/providers/openrouter')).last4, 'aaaa');
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.send(B, chat.id, 'second from B');
  assert.equal(router().at(-1)!.apiKey, KEY_B, 'their own key wins');
  assert.equal(
    (
      h.runtime.store.db
        .prepare(
          "SELECT meta FROM cost_events WHERE source='openrouter' AND account=? ORDER BY at DESC, rowid DESC",
        )
        .get(B)!.meta as string
    ).includes('via'),
    false,
  );

  await h.partner.post('/api/v1/providers/openrouter/key/remove', {});
  assert.equal(
    (await h.partner.post('/api/v1/household/sharing', { service: 'openrouter', enabled: false }))
      .status,
    403,
    'only the owner decides',
  );
  assert.equal(
    (await h.owner.post('/api/v1/household/sharing', { service: 'openrouter', enabled: false }))
      .status,
    200,
  );
  const calls = router().length;
  await assert.rejects(h.send(B, chat.id, 'third from B'), /your account has no OpenRouter key/);
  assert.equal(router().length, calls, 'nothing was sent');
  assert.equal((await h.partner.get('/api/v1/providers/openrouter')).usingHouseholdKey, false);
  assert.equal(
    (await h.owner.post('/api/v1/household/sharing', { service: 'google', enabled: true })).status,
    400,
    'a service that never falls back has no switch',
  );
});

test('K1 ChatGPT: the owner’s sign-in serves a signed-out member, their own wins, and the switch ends it', async (t) => {
  const h = await household(t, { signedIn: ['owner'] });
  const bot = h.runtime.createBot({ name: 'Helper', provider: 'openai', model: 'gpt-6-sol' });
  const chat = await h.sharedChat(bot);
  await h.send(B, chat.id, 'ask one');
  assert.deepEqual(
    h.calls.map((c) => c.signIn),
    ['owner'],
    'the member’s request ran on the owner’s sign-in',
  );
  assert.equal(
    (
      h.runtime.store.db
        .prepare("SELECT meta FROM cost_events WHERE source='subscription_model' AND account=?")
        .get(B)!.meta as string
    ).includes('"via":"owner"'),
    true,
  );
  assert.equal((await h.partner.get('/api/v1/providers/subscription')).usingHouseholdSignIn, true);

  h.who.add(B);
  await h.runtime.subscriptions.refresh(B, 'signed_in');
  h.calls.length = 0;
  await h.send(B, chat.id, 'ask two');
  assert.deepEqual(
    h.calls.map((c) => c.signIn),
    [B],
    'once signed in themselves, only their own is used',
  );

  h.who.delete(B);
  await h.runtime.subscriptions.refresh(B);
  await h.owner.post('/api/v1/household/sharing', { service: 'chatgpt', enabled: false });
  h.calls.length = 0;
  await assert.rejects(h.send(B, chat.id, 'ask three'), /Sign in to your own ChatGPT/);
  assert.deepEqual(h.calls, []);
});

test('K2 only credentials that pay for a call fall back; nothing that opens the owner’s data or machines does', async () => {
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, SECRET),
    credentials = new Credentials({ db, keys });
  const services = {
    falls: [
      'openrouter',
      'tavily',
      'firecrawl',
      'gemini',
      'google-cloud',
      'deepgram',
      'openai',
      'elevenlabs',
      'cartesia',
      'groq',
      'xai',
      'fish',
    ],
    stays: [
      'google',
      'microsoft',
      'mxr',
      'vault',
      'home-assistant',
      'kokoro',
      'caramel',
      'whisper-local',
      'ollama',
    ],
  };
  assert.deepEqual([...FALLS_BACK].sort(), [...services.falls, 'chatgpt'].sort());
  for (const service of [...services.falls, ...services.stays])
    keys.set('owner', service, `${service}-owner-key-value`);
  const resolved = (account: string) =>
    Object.fromEntries(
      [...services.falls, ...services.stays].map((service) => [
        service,
        credentials.forAccount(account, service).owner,
      ]),
    );
  const member = resolved(B),
    owner = resolved('owner');
  assert.deepEqual(
    services.falls.map((s) => member[s]),
    services.falls.map(() => HOUSEHOLD_OWNER),
  );
  assert.deepEqual(
    services.stays.map((s) => member[s]),
    services.stays.map(() => SELF),
  );
  assert.deepEqual(
    services.stays.map((s) => credentials.forAccount(B, s).credential),
    services.stays.map(() => null),
    'the member gets no credential at all',
  );
  assert.equal(
    Object.values(owner).every((who) => who === SELF),
    true,
    'the owner always uses their own',
  );
  assert.equal(
    credentials.forAccount(B, 'openrouter').credential!.get(),
    'openrouter-owner-key-value',
  );

  keys.set(B, 'openrouter', 'member-own-key');
  keys.set(B, 'tavily', 'member-tavily');
  assert.equal(credentials.forAccount(B, 'openrouter').credential!.get(), 'member-own-key');
  keys.remove('owner', 'tavily');
  assert.equal(
    credentials.forAccount('owner', 'tavily').credential,
    null,
    'the owner has none and the member’s is not borrowed',
  );
  credentials.setShared('groq', false);
  assert.deepEqual(
    [credentials.forAccount(B, 'groq').credential, credentials.forAccount(B, 'openai').owner],
    [null, HOUSEHOLD_OWNER],
  );
  assert.throws(() => credentials.setShared('google', false), /can’t be shared/);
});

test('K2 a member never reaches the owner’s Home Assistant', async (t) => {
  const h = await household(t);
  const bot = h.runtime.createBot({ name: 'Helper' });
  const keys = h.runtime.credentials.keys as ProviderKeys;
  keys.set('owner', 'home-assistant', 'owner-ha-token');
  h.runtime.store.db
    .prepare('INSERT INTO home_assistant_links VALUES (?,?,?,?)')
    .run('owner', 'http://ha.local:8123', 'ha.local:8123', Date.now());
  const homeAssistant = new HomeAssistant({ db: h.runtime.store.db, keys });
  assert.equal(homeAssistant.link(B), null);
  assert.equal(
    (await homeAssistant.run({ action: 'states' }, { account: B })).status,
    'setup_needed',
  );
});
