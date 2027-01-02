import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { meteredModels } from '../../server/models/metered-models.ts';
import { Costs } from '../../server/spend/costs.ts';
import {
  fakeOpenRouter,
  scriptedOpenRouter,
  KEY_A,
  KEY_B,
  LIVE,
} from '../support/openrouter-fixture.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Context, JsonObject, Message } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { ModelSet, PiModel } from '../../server/models/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];

type ToolStep = [name: string, args: JsonObject];
type Plan = (ToolStep | ((results: Message[]) => ToolStep))[];
type Call = {
  provider: string;
  id: string;
  apiKey: string | undefined;
  cost: unknown;
  input: string;
};

const B = 'account:b-account';
const SONNET = 'anthropic/claude-sonnet-5.5';
const HAIKU = 'anthropic/claude-haiku-5.5';
const SUBSCRIPTION: Choice = {
  provider: 'openai',
  id: 'gpt-4.1',
  name: 'Scripted subscription',
  input: ['text', 'image'],
};

function scripted(plans: Map<string, Plan>, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    calls.push({
      provider: model.provider,
      id: model.id,
      apiKey: options.apiKey,
      cost: model.cost,
      input,
    });
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const step = plan[results.length];
    const next = typeof step === 'function' ? step(results) : step;
    const usage = {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(model, usage);
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage,
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function household(
  t: TestContext,
  openrouterFixture: Parameters<typeof fakeOpenRouter>[0] = {},
) {
  const plans = new Map<string, Plan>(),
    calls: Call[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-openrouter-'));
  const remote = fakeOpenRouter(openrouterFixture);
  const logs: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const)
    console[name] = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };
  const runtime = await createRuntime(dir, {
    models: scripted(plans, calls),
    modelChoices: [SUBSCRIPTION],
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: remote.fetch },
  });
  for (const service of ['openrouter', 'chatgpt']) runtime.credentials.setShared(service, false);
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
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    get: async (path: string) =>
      v1(path, await (await viaV1(url, path, { headers: { 'x-test-account': who } })).json()),
    raw: async (path: string) =>
      (await viaV1(url, path, { headers: { 'x-test-account': who } })).text(),
  });
  const send = async (account: string, chatId: string, text: string, options = {}) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
        ...options,
      })
    ).wait(ctx);
  return {
    dir,
    runtime,
    plans,
    calls,
    logs,
    owner: as('bk'),
    partner: as('b-account'),
    send,
  };
}
const routerCalls = (calls: Call[]) => calls.filter((c) => c.provider === 'openrouter');

test('a schedule on a bot the owner set to a paid model pays with the key of the account that approved it', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.owner.get('/api/state');
  await h.partner.get('/api/state');
  const router = h.runtime.createBot({ name: 'Router' });
  await h.owner.post('/api/v1/preferences/change', {
    botId: router.id,
    setting: 'model',
    value: { provider: 'openrouter', model: SONNET },
  });
  h.runtime.store.db
    .prepare('INSERT INTO bot_shares VALUES (?,?,?,?)')
    .run(router.id, B, 'owner', Date.now());
  const routerChat = await h.runtime.createChat(router.id, '', null, B);
  const schedule = h.runtime.automation.create(
    { chatId: routerChat.id, prompt: 'daily digest', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true, account: B },
  );
  h.runtime.store.db
    .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
    .run(Date.now() - 1000, schedule.id);
  await h.runtime.automation.tick();
  for (let i = 0; i < 100 && !routerCalls(h.calls).length; i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    routerCalls(h.calls).map((c) => c.apiKey),
    [KEY_B],
    'the owner set the bot’s model, but B approved the schedule, so B pays',
  );
  assert.ok(
    h.runtime.store.db
      .prepare("SELECT account FROM cost_events WHERE source='openrouter'")
      .all()
      .every((row) => row.account === B),
  );
});

test('a key removed mid-run stops the next paid request, and the run says so plainly', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const bot = h.runtime.createBot({ name: 'Paid' });
  await h.owner.post('/api/v1/preferences/change', {
    botId: bot.id,
    setting: 'model',
    value: { provider: 'openrouter', model: SONNET },
  });
  h.plans.set('look then answer', [
    () => {
      if (routerCalls(h.calls).length) h.runtime.openrouter.removeKey('owner');
      return ['app_status', {}];
    },
  ]);
  const chat = await h.runtime.createChat(bot.id);
  await h.send('owner', chat.id, 'look then answer');
  assert.equal(routerCalls(h.calls).length, 1, 'the second request was never sent');
  const view = await h.runtime.monitor(chat.id);
  assert.match(JSON.stringify(view), /no OpenRouter key/);
  assert.equal(h.runtime.openrouter.reservations.size, 0, 'no reservation is left behind');
});

test('the key never appears in state, events, logs, errors, snapshots, the ledger or transcripts', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  const bot = h.runtime.createBot({ name: 'Paid' });
  await h.owner.post('/api/v1/preferences/change', {
    botId: bot.id,
    setting: 'model',
    value: { provider: 'openrouter', model: SONNET },
  });
  h.plans.set('inspect', [['app_status', {}]]);
  const chat = await h.runtime.createChat(bot.id);
  await h.send('owner', chat.id, 'inspect and answer');
  await h.send(B, chat.id, 'and B too');
  await assert.rejects(
    h.send('owner', chat.id, 'x'.repeat(40000)),
    (error: Error) => !error.message.includes(KEY_A),
  );
  const bad = await h.owner.post('/api/v1/providers/openrouter/key', {
    key: 'sk-or-v1-not-a-real-key-zzzzzzzzzzzzzzzz',
  });
  const outputs = [
    await h.owner.raw('/api/state'),
    await h.partner.raw('/api/state'),
    await h.owner.raw(`/api/state?chat=${chat.id}`),
    await h.owner.raw('/api/v1/providers/openrouter'),
    await h.partner.raw('/api/v1/providers/openrouter'),
    JSON.stringify(bad),
    JSON.stringify(await h.runtime.snapshot(chat.id)),
    JSON.stringify(h.runtime.events.buffer),
    JSON.stringify(h.runtime.store.activity()),
    JSON.stringify(h.runtime.store.db.prepare('SELECT * FROM cost_events').all()),
    h.logs.join('\n'),
  ];
  await h.runtime.close();
  h.runtime.close = async () => {};
  for (const name of await readdir(h.dir))
    if (/\.sqlite(-wal)?$/.test(name))
      outputs.push((await readFile(join(h.dir, name))).toString('latin1'));
  const all = outputs.join('\n');
  for (const secret of [KEY_A, KEY_B, KEY_A.slice(9, 40), KEY_B.slice(9, 40)])
    assert.equal(all.includes(secret), false, `found ${secret.slice(0, 12)}…`);
  assert.ok(routerCalls(h.calls).length >= 2, 'the fixture run really used both keys');
});

test('a summary (compaction) of a paid chat uses the same requester’s key and is recorded as compaction', async () => {
  const db = new DatabaseSync(':memory:');
  const costs = new Costs(db);
  const seen: (string | undefined)[] = [];
  const inner = fake<ModelSet>({
    streamSimple: (model, context, options) => {
      seen.push(options!.apiKey);
      const stream = createAssistantMessageEventStream();
      const message = fake<AssistantMessage>({
        role: 'assistant',
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'summary' }],
        stopReason: 'stop',
        timestamp: Date.now(),
        usage: {
          input: 10,
          output: 10,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 20,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.000002 },
        },
      });
      queueMicrotask(() => {
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    },
  });
  const openrouter = fake<Parameters<typeof meteredModels>[1]['openrouter']>(scriptedOpenRouter());
  const metered = meteredModels(inner, {
    db,
    costs,
    openrouter,
    requestOf: (chatId) =>
      chatId === 'chat' ? { account: B, runId: 'run', chatId, botId: 'bot' } : null,
  });
  metered.bindSession('session-1', 'chat');
  await metered.completeSimple(
    fake<PiModel>({ provider: 'openrouter', id: SONNET }),
    { messages: [] },
    { sessionId: 'session-1', apiKey: 'caller-supplied' },
  );
  assert.deepEqual(seen, [`key-of-${B}`]);
  const row = db.prepare('SELECT * FROM cost_events').get() as {
    kind: string;
    account: string;
    amountMicros: number;
  };
  assert.deepEqual([row.kind, row.account, row.amountMicros], ['compaction', B, 2]);
  const unknown = await metered.completeSimple(
    fake<PiModel>({ provider: 'openrouter', id: SONNET }),
    { messages: [] },
    { sessionId: 'unbound' },
  );
  assert.equal(unknown.stopReason, 'error');
  assert.match(unknown.errorMessage!, /which account/);
  assert.equal(seen.length, 1);
});

test('a bot can’t pick a pay-per-use model itself, a person picks only from their own list, and a non-owner with a key can create a bot on one (D-UI-186)', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const bot = h.runtime.createBot({ name: 'Ambitious' });
  assert.throws(
    () =>
      h.runtime.preferences.change(
        { botId: bot.id, setting: 'model', value: { provider: 'openrouter', model: SONNET } },
        'bot',
        { account: 'owner' },
      ),
    /Only a person/,
  );
  assert.throws(
    () =>
      h.runtime.preferences.change(
        { botId: bot.id, setting: 'model', value: { provider: 'openrouter', model: SONNET } },
        'human',
        { account: B },
      ),
    /your own list/,
  );
  assert.throws(
    () =>
      h.runtime.preferences.change(
        { botId: bot.id, setting: 'model', value: { provider: 'openrouter', model: HAIKU } },
        'human',
        { account: 'owner' },
      ),
    /orchestrator|Fast|Small/,
  );
  assert.equal(
    (await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B })).status,
    200,
  );
  const models = (await h.partner.get('/api/state')).models;
  assert.ok(
    models.some(
      (m: { provider: string; id: string; payPerUse: boolean }) =>
        m.provider === 'openrouter' && m.id === SONNET && m.payPerUse === true,
    ),
  );
  const created = await h.partner.post('/api/v1/bots', {
    name: 'Own Key Bot',
    instructions: '',
    provider: 'openrouter',
    model: SONNET,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.provider, 'openrouter');
  assert.equal(created.body.data.model, SONNET);
  const desk = await h.partner.post('/api/v1/desks', { botId: created.body.data.id });
  assert.equal(desk.status, 201);
});

test('a newly released OpenRouter model absent from pi’s static catalog shows in state, creates a bot, and runs a turn', async (t) => {
  const neon = 'google/gemini-4-neon';
  const h = await household(t, {
    data: [
      {
        id: neon,
        name: 'Google: Gemini 4 Neon',
        canonical_slug: 'google/gemini-4-neon-20261118',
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
        endpoints: ['/api/v1/chat/completions'],
        reasoning: {
          mandatory: true,
          supported_efforts: ['xhigh', 'high', 'medium', 'low'],
        },
      },
      ...LIVE,
    ],
  });
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  const state = await h.owner.get('/api/state');
  const listed = state.models.find(
    (m: { provider: string; id: string; tier?: string }) =>
      m.provider === 'openrouter' && m.id === neon,
  );
  assert.ok(listed, 'Gemini 4 Neon appears in curated OpenRouter models');
  assert.equal(listed.tier, 'strongest');

  const created = await h.owner.post('/api/v1/bots', {
    name: 'Neon Bot',
    instructions: 'Answer clearly.',
    provider: 'openrouter',
    model: neon,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const desk = await h.owner.post('/api/v1/desks', { botId: created.body.data.id });
  assert.equal(desk.status, 201);

  h.plans.set('hello neon', [['app_status', {}]]);
  await h.send('owner', desk.body.data.chatId, 'hello neon');
  const neonCalls = routerCalls(h.calls).filter((c) => c.id === neon);
  assert.ok(neonCalls.length >= 1, 'Gemini 4 Neon ran the turn');
  assert.equal(neonCalls[0]!.apiKey, KEY_A);
  assert.deepEqual(neonCalls[0]!.cost, {
    input: 3,
    output: 15,
    cacheRead: 0.15,
    cacheWrite: 0.083333,
  });
});

test('a request the monthly limit refused is a failure with its reason, not an unknown outcome', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const bot = h.runtime.createBot({ name: 'Router' });
  await h.owner.post('/api/v1/preferences/change', {
    botId: bot.id,
    setting: 'model',
    value: { provider: 'openrouter', model: SONNET },
  });
  const chat = await h.runtime.createChat(bot.id, '', null, 'owner');
  const ask = async () => {
    const operationId = randomUUID();
    const sent = await h.owner.post(`/api/v1/chats/${chat.id}/messages`, {
      operationId,
      text: 'Say hello.',
    });
    assert.equal(sent.status, 202);
    for (;;) {
      const receipt = (await h.owner.get(`/api/v1/operations/${operationId}`)).data;
      if (!['queued', 'running'].includes(receipt.execution)) return receipt;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  h.runtime.budgets.setOverall('owner', 0.01);
  const refused = await ask();
  const transcript = await h.owner.raw(`/api/v1/chats/${chat.id}/transcript`);
  assert.equal(routerCalls(h.calls).length, 0);
  assert.equal(refused.execution, 'failed');
  assert.match(transcript, /overall monthly limit of \$0\.01 is used up/);

  h.runtime.budgets.setOverall('owner', null);
  assert.equal((await ask()).execution, 'succeeded');
});
