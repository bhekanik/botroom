import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fakeOpenRouter, KEY_B } from '../support/openrouter-fixture.ts';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import {
  subscriptionAuthPath,
  createSubscriptionRuntime,
  subscriptionChoices,
  subscriptionModels,
} from '../../server/models/subscriptions.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { SubscriptionRuntime } from '../../server/models/subscriptions.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];

type Call = {
  signIn: string;
  provider: string;
  model: string;
  input: string;
  apiKey: string | undefined;
};
type Plan = { tool?: [name: string, args: JsonObject]; error?: string } | null;
type Calls = Call[] & {
  script?: (call: { input: string; signIn: string; provider: string; model: string }) => Plan;
};

const B = 'account:b-account';
const SOL: Choice = { provider: 'openai', id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', input: ['text'] };

function account(name: string, calls: Calls, signedIn: Set<string>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    const stream = createAssistantMessageEventStream();
    const last = context.messages.findLast((x) => x.role === 'user')?.content;
    const input =
      typeof last === 'string'
        ? last
        : (last || [])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    calls.push({
      signIn: name,
      provider: model.provider,
      model: model.id,
      input,
      apiKey: options.apiKey,
    });
    const usage = {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const plan =
      calls.script?.({ input, signIn: name, provider: model.provider, model: model.id }) ?? null;
    queueMicrotask(() => {
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: Date.now(),
        usage,
        content: plan?.tool
          ? [{ type: 'toolCall', id: randomUUID(), name: plan.tool[0], arguments: plan.tool[1] }]
          : [{ type: 'text', text: `Done by ${name}.` }],
        stopReason: plan?.tool ? 'toolUse' : 'stop',
      };
      if (plan?.error) {
        message.content = [];
        message.stopReason = 'error';
        message.errorMessage = plan.error;
        stream.push({ type: 'error', reason: 'error', error: message });
        stream.end(message);
        return;
      }
      stream.push({ type: 'done', reason: message.stopReason as 'toolUse' | 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  m.login = fake<typeof m.login>(async () => {
    signedIn.add(name);
    return {};
  });
  m.logout = async (provider) => {
    if (provider === 'openai') signedIn.delete(name);
  };
  return m;
}

async function workspace(t: TestContext, { signedIn = ['owner'] }: { signedIn?: string[] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-own-signin-'));
  const calls: Calls = [],
    who = new Set(signedIn);
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const remote = fakeOpenRouter();
  const runtime = await createRuntime(dir, {
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: remote.fetch },
    subscriptionAccount: (name) => ({
      models: account(name, calls, who),
      choices: () => (who.has(name) ? [SOL] : []),
    }),
  });
  runtime.credentials.setShared('chatgpt', false);
  for (const name of signedIn) await runtime.subscriptions.load(name);
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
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
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': id },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    get: async (path: string) =>
      v1(path, await (await viaV1(url, path, { headers: { 'x-test-account': id } })).json()),
  });
  const send = async (who_: string, chatId: string, text: string, source = 'owner') =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source,
        ...(source === 'owner' ? { words: 'person' } : {}),
        account: who_,
      })
    ).wait(ctx);
  return { dir, runtime, calls, who, owner: as('bk'), partner: as('b-account'), send };
}
test('each account’s run uses its own sign-in; a signed-out account never gets another account’s', async (t) => {
  const h = await workspace(t, { signedIn: ['owner', B] });
  const mine = h.runtime.createBot({ name: 'Owner PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const theirs = h.runtime.createBot(
    { name: 'Partner PA', provider: 'openai', model: 'gpt-6.1-sol' },
    B,
  );
  assert.equal(
    (await h.send('owner', (await h.runtime.createChat(mine.id)).id, 'owner asks')).status,
    'done',
  );
  assert.equal(
    (await h.send(B, (await h.runtime.createChat(theirs.id, '', null, B)).id, 'partner asks'))
      .status,
    'done',
  );
  assert.deepEqual(
    h.calls.map((c) => [
      c.signIn,
      c.input.includes('owner asks')
        ? 'owner asks'
        : c.input.includes('partner asks')
          ? 'partner asks'
          : c.input,
    ]),
    [
      ['owner', 'owner asks'],
      [B, 'partner asks'],
    ],
  );

  h.calls.length = 0;
  assert.equal((await h.partner.post('/api/v1/providers/subscription/sign-out', {})).status, 200);
  const chat = await h.runtime.createChat(theirs.id, '', null, B);
  await assert.rejects(
    h.runtime.submit(chat.id, 'partner again', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: B,
    }),
    /Sign in to your own ChatGPT/,
  );
  assert.deepEqual(h.calls, [], 'nothing was sent on anyone’s sign-in');
  assert.throws(
    () => h.runtime.createBot({ name: 'Another', provider: 'openai', model: 'gpt-6.1-sol' }, B),
    /Sign in to your own ChatGPT/,
  );
  assert.deepEqual(
    (await h.partner.get('/api/state')).models
      .filter((m: { provider: string }) => m.provider === 'openai')
      .map((m: { needsSignIn?: boolean }) => m.needsSignIn),
    [true],
  );
  assert.equal(
    (await h.send('owner', (await h.runtime.createChat(mine.id)).id, 'owner still')).status,
    'done',
  );
  assert.deepEqual(
    (h.calls as Call[]).map((c) => c.signIn),
    ['owner', 'owner'],
    'the owner’s recap and reply both use the owner’s sign-in',
  );
});

test('the request gate refuses a subscription model for a signed-out or unknown requester and never uses the base runtime', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { meteredModels } = await import('../../server/models/metered-models.ts');
  const db = new DatabaseSync(':memory:'),
    calls: Calls = [],
    who = new Set(['owner']);
  const base = account('base', calls, who),
    own: Record<string, ReturnType<typeof account>> = { owner: account('owner', calls, who) };
  const sessions = { s1: { account: 'owner', chatId: 'c1' }, s2: { account: B, chatId: 'c2' } };
  const metered = meteredModels(
    base,
    fake<Parameters<typeof meteredModels>[1]>({
      db,
      requestOf: (chatId) => Object.values(sessions).find((x) => x.chatId === chatId) ?? null,
      openrouter: {},
      costs: { record() {} } as unknown as Parameters<typeof meteredModels>[1]['costs'],
      subscriptionFor: (name) =>
        own[name]
          ? { streamSimple: (...args) => own[name]!.streamSimple(...args), via: () => 'self' }
          : null,
    }),
  );
  metered.bindSession('s1', 'c1');
  metered.bindSession('s2', 'c2');
  const model = base.getModel('openai', 'gpt-4.1') ?? base.getModels('openai')[0]!;
  const ask = (sessionId: string) =>
    metered
      .streamSimple(
        model,
        { messages: [{ role: 'user', content: 'hi', timestamp: 0 }] },
        { sessionId },
      )
      .result();
  assert.equal((await ask('s1')).stopReason, 'stop');
  const refused = await ask('s2');
  assert.equal(refused.stopReason, 'error');
  assert.match(refused.errorMessage!, /Sign in to your own ChatGPT/);
  const unknown = await ask('unbound');
  assert.equal(unknown.stopReason, 'error');
  assert.match(unknown.errorMessage!, /couldn’t tell which account/);
  assert.deepEqual(
    calls.map((c) => c.signIn),
    ['owner'],
    'only the owner’s own runtime answered; the base runtime never did',
  );
  db.close();
});

test('delegated and internal runs use their requester’s own sign-in', async (t) => {
  const h = await workspace(t, { signedIn: ['owner', B] });
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6.1-sol' }, B);
  const helper = h.runtime.createBot(
    { name: 'Helper', provider: 'openai', model: 'gpt-6.1-sol' },
    B,
  );
  const chat = await h.runtime.createChat(lead.id, '', null, B);
  let delegated = false;
  h.calls.script = ({ input }) =>
    !delegated && input.includes('delegate it')
      ? ((delegated = true), { tool: ['message_bot', { bot: helper.id, message: 'Do the task' }] })
      : null;
  await h.send(B, chat.id, 'delegate it');
  const signIns = new Set(h.calls.map((c) => c.signIn));
  assert.ok(
    h.calls.some((c) => c.input.includes('Do the task')),
    JSON.stringify(h.calls),
  );
  assert.deepEqual(
    [...signIns],
    [B],
    'every call, the delegated one included, ran on the requester’s sign-in',
  );
  h.calls.length = 0;
  h.calls.script = undefined;
  const nightly = await h.runtime.createChat(lead.id, '', null, B);
  assert.equal((await h.send(B, nightly.id, 'nightly digest', 'internal')).status, 'done');
  assert.deepEqual([...new Set(h.calls.map((c) => c.signIn))], [B]);
});

test('migration: the owner keeps the existing store, others get their own, and a new runtime reloads a saved sign-in', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-own-path-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const legacy = join(dir, 'pi-auth.json');
  assert.equal(
    subscriptionAuthPath(dir, 'owner', legacy, 'owner'),
    legacy,
    'the owner’s sign-in is the store Botroom always used',
  );
  assert.equal(
    subscriptionAuthPath(dir, 'owner', undefined, 'owner'),
    undefined,
    'unset still means Pi’s default location',
  );
  const other = subscriptionAuthPath(dir, B, legacy, 'owner');
  assert.notEqual(other, subscriptionAuthPath(dir, 'account:c-account', legacy, 'owner'));
  await writeFile(
    legacy,
    JSON.stringify({
      openai: { type: 'oauth', access: 'SENTINEL', refresh: 'SENTINEL', expires: 1 },
    }),
  );
  const runtime = await createSubscriptionRuntime({ authPath: other });
  assert.deepEqual(await subscriptionChoices(runtime), []);
  assert.equal(
    JSON.parse(await readFile(legacy, 'utf8')).openai.access,
    'SENTINEL',
    'the old store is untouched and readable by older code',
  );
  await mkdir(dirname(other!), { recursive: true });
  await writeFile(
    other!,
    JSON.stringify({
      openai: {
        type: 'oauth',
        access: 'MEMBER',
        refresh: 'MEMBER',
        expires: Date.now() + 3_600_000,
      },
    }),
  );
  const restarted = await createSubscriptionRuntime({
    authPath: subscriptionAuthPath(dir, B, legacy, 'owner'),
  });
  assert.ok((await subscriptionChoices(restarted)).length > 0);
});

test('one person signs in at a time: a second account waits instead of sharing the callback', async (t) => {
  const h = await workspace(t, { signedIn: [] });
  const owner = await h.runtime.subscriptions.load('owner');
  owner!.models.login = (_p, _t, interaction) =>
    new Promise((_resolve, reject) =>
      interaction
        .prompt(fake<Parameters<typeof interaction.prompt>[0]>({ type: 'manual_code' }))
        .catch(reject),
    );
  const started = await h.owner.post('/api/v1/providers/subscription/flows', {});
  assert.equal(started.status, 202);
  const second = await h.partner.post('/api/v1/providers/subscription/flows', {});
  assert.equal(second.status, 400);
  assert.match(second.body.error.message, /Someone else is signing in/);
  assert.doesNotMatch(JSON.stringify(second.body), /owner|bk/i);
  assert.equal(
    (await h.partner.get('/api/v1/providers/subscription')).flow,
    null,
    'the partner never sees the owner’s sign-in link',
  );
});

test('the server’s E2B key runs cloud computers only for the workspace owner’s requests (D-UI-352)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-own-e2b-'));
  const runtime = await createRuntime(dir, {
    models: createModels(),
    modelChoices: [SOL],
    cloudConfig: { enabled: false, apiKey: 'e2b-fixture-not-a-key', allowedBots: [] },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const theirs = runtime.createBot({ name: 'Theirs', provider: 'openai', model: 'gpt-6.1-sol' }, B);
  const chat = await runtime.createChat(theirs.id, '', null, B);
  await assert.rejects(
    runtime.cloud.acquire({ chatId: chat.id, requestId: 'r1', account: B }),
    /workspace owner’s E2B account.*Nothing was started/,
  );
  const mine = runtime.createBot({ name: 'Mine', provider: 'openai', model: 'gpt-6.1-sol' });
  const own = await runtime.createChat(mine.id);
  assert.equal(
    (await runtime.cloud.acquire({ chatId: own.id, requestId: 'r2' })).status,
    'waiting_resource',
  );
});

test('a new bot keeps its subscription preference when the same model is available on OpenRouter', async (t) => {
  const h = await workspace(t);
  h.runtime.modelSettings.set('new_bot', { provider: SOL.provider, model: SOL.id });
  assert.equal(
    (await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B })).status,
    200,
  );
  await h.runtime.openrouter.catalog(B);
  const bot = h.runtime.createBot({ name: 'Subscription first' }, B);
  assert.equal(bot.provider, 'openai');
  assert.equal(bot.model, SOL.id);
  const chat = await h.runtime.createChat(bot.id, 'Outing', null, B);
  assert.equal((await h.send(B, chat.id, 'hello')).status, 'done');
  assert.equal(h.calls.at(-1)?.provider, 'openrouter');
  assert.equal(h.calls.at(-1)?.model, 'openai/gpt-6.1-sol');
  h.who.add(B);
  await h.runtime.subscriptions.refresh(B, 'signed_in');
  assert.equal((await h.send(B, chat.id, 'hello again')).status, 'done');
  assert.equal(h.calls.at(-1)?.provider, 'openai');
  assert.equal(h.calls.at(-1)?.model, SOL.id);
});

for (const failure of ['authentication', 'outage'])
  test(`a sanitized OAuth refresh ${failure} retries only the requester-owned route and preserves its credential state`, async (t) => {
    const h = await workspace(t, { signedIn: ['owner', B] });
    await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
    const bot = h.runtime.createBot(
      { name: 'Refresh failure', provider: 'openai', model: SOL.id },
      B,
    );
    const chat = await h.runtime.createChat(bot.id, 'Expired refresh', null, B);
    h.runtime.subscriptions.entry(B)!.guarded = subscriptionModels(
      fake<SubscriptionRuntime>({
        isUsingSubscription: () => true,
        getAuth: async () => {
          throw new Error(
            `OAuth refresh failed: ${failure === 'authentication' ? 'invalid_grant' : 'fetch failed'} SECRET_PROVIDER_BODY`,
          );
        },
      }),
    );
    assert.equal((await h.send(B, chat.id, 'recover after refresh failed')).status, 'done');
    assert.deepEqual(
      h.calls.map((c) => [c.provider, c.model, c.apiKey]),
      [['openrouter', 'openai/gpt-6.1-sol', KEY_B]],
    );
    const connection = await h.partner.get('/api/v1/providers/subscription');
    assert.equal(connection.expired, failure === 'authentication');
    assert.equal(connection.connected, failure !== 'authentication');
    assert.equal((await h.owner.get('/api/v1/providers/subscription')).expired, false);
    const attempts = h.runtime.modelFallback.attempts(h.runtime.store.latestRun(chat.id)!.id);
    assert.equal(attempts[0]!.failure, failure);
    assert.deepEqual(
      h.runtime.attention.pending().map((item) => [item.chatId, item.target.split('-')[0]]),
      failure === 'authentication' ? [[chat.id, 'chatgpt']] : [],
    );
    assert.doesNotMatch(JSON.stringify(await h.runtime.monitor(chat.id)), /SECRET_PROVIDER_BODY/);
  });
