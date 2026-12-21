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
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fakeOpenAICompatible, KEY } from '../support/openai-compatible-fixture.ts';
import { matchesFilter, parseFilter } from '../../server/models/custom-providers.ts';
import { customProvidersModelOf } from '../../server/models/custom-provider-models.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ChatBody, Reply } from '../support/openai-compatible-fixture.ts';

import type { Access } from '../../server/access/index.ts';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];

const B = 'account:b-account';
const SUBSCRIPTION: Choice = {
  provider: 'openai',
  id: 'gpt-4.1',
  name: 'Scripted subscription',
  input: ['text', 'image'],
};
const GROK = 'openrouter/x-ai/grok-4.7',
  LUNA = 'gpt-6-luna';

function scripted() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'stop',
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function household(t: TestContext, { reply }: { reply?: (body: ChatBody) => Reply } = {}) {
  const remote = await fakeOpenAICompatible(reply ? { reply } : {});
  const dir = await mkdtemp(join(tmpdir(), 'botroom-custom-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const runtime = await createRuntime(dir, {
    models: scripted(),
    modelChoices: [SUBSCRIPTION],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });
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
    await remote.close();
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
  });
  const send = async (account: string, chatId: string, text: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  return { runtime, remote, owner: as('bk'), member: as('b-account'), send };
}
const replyOf = async (runtime: Runtime, chatId: string) =>
  (await runtime.monitor(chatId)).entries
    .flatMap((entry) => entry.model ?? [])
    .filter((m) => m.role === 'assistant')
    .at(-1);
const form = (remote: { url: string }, extra = {}) => ({
  name: 'Home gateway',
  baseUrl: remote.url,
  key: KEY,
  filter: 'openrouter/*, ollama/*',
  ...extra,
});

test('a filtered provider connects, answers a bot with streaming and a tool call, records tokens only, and serves the household under the owner’s filter', async (t) => {
  let step = 0;
  const h = await household(t, {
    reply: (body) =>
      step++ === 0
        ? { toolCall: { name: 'app_status', arguments: {} } }
        : { text: `Answer from ${body.model}.` },
  });

  const wrong = await h.owner.post(
    '/api/v1/providers/custom/test',
    form(h.remote, { key: 'sk-wrong-key-123456' }),
  );
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error.message, new RegExp(`refused the API key.*${h.remote.url}/models`));
  assert.deepEqual((await h.owner.get('/api/v1/providers/custom')).providers, []);
  const tested = await h.owner.post('/api/v1/providers/custom/test', form(h.remote));
  assert.equal(tested.body.url, `${h.remote.url}/models`);
  assert.deepEqual(
    tested.body.models,
    [GROK, 'openrouter/google/gemini-3-flash', 'ollama/qwen3:8b'],
    'in the server’s own order',
  );
  assert.equal(tested.body.count, 5);
  assert.deepEqual(
    (await h.owner.get('/api/v1/providers/custom')).providers,
    [],
    'a test saves nothing',
  );

  const created = await h.owner.post('/api/v1/providers/custom', form(h.remote));
  assert.equal(created.status, 201);
  const { id } = created.body;
  assert.equal(created.body.key.last4, KEY.slice(-4));
  assert.ok(!JSON.stringify(created.body).includes(KEY), 'the key is never returned');
  assert.ok(
    !created.body.models.some((m: { id: string }) => m.id === LUNA),
    'the ChatGPT-plan model is absent from the catalogue',
  );
  const mine = (await h.owner.get('/api/state')).models.filter(
    (m: { provider: string }) => m.provider === id,
  );
  assert.deepEqual(
    mine.map((m: { id: string; group: string }) => [m.id, m.group]),
    [
      ['ollama/qwen3:8b', 'Home gateway'],
      ['openrouter/google/gemini-3-flash', 'Home gateway'],
      [GROK, 'Home gateway'],
    ],
  );

  const bot = h.runtime.createBot({ name: 'Gateway' });
  assert.equal(
    (
      await h.owner.post('/api/v1/preferences/change', {
        botId: bot.id,
        setting: 'model',
        value: { provider: id, model: GROK },
      })
    ).status,
    200,
  );
  const chat = await h.runtime.createChat(bot.id);
  await h.send('owner', chat.id, 'check the app');
  const [first, second] = h.remote.state.requests;
  assert.deepEqual(
    [first!.model, first!.stream, first!.authorization],
    [GROK, true, `Bearer ${KEY}`],
  );
  assert.ok(
    (first!.tools as { function: { name: string } }[]).some(
      (tool) => tool.function.name === 'app_status',
    ),
  );
  assert.ok(
    (second!.messages as { role: string; tool_call_id?: string }[]).some(
      (m) => m.role === 'tool' && m.tool_call_id === 'call_1',
    ),
  );
  assert.match(
    JSON.stringify((await replyOf(h.runtime, chat.id))!.content),
    new RegExp(`Answer from ${GROK}`),
  );
  const rows = h.runtime.store.db
    .prepare("SELECT * FROM cost_events WHERE source='custom_model'")
    .all() as {
    account: string;
    resource: string;
    amountMicros: number | null;
    kind: string;
    quantity: string;
  }[];
  assert.ok(rows.length >= 2);
  assert.deepEqual(
    [rows[0]!.account, rows[0]!.resource, rows[0]!.amountMicros, rows[0]!.kind],
    ['owner', `${id}/${GROK}`, null, 'conversation'],
  );
  assert.deepEqual(JSON.parse(rows[0]!.quantity), {
    inputTokens: 120,
    outputTokens: 30,
    cacheRead: 0,
    cacheWrite: 0,
  });

  const memberModels = (await h.member.get('/api/state')).models.filter(
    (m: { provider: string }) => m.provider === id,
  );
  assert.deepEqual(
    memberModels.map((m: { id: string }) => m.id),
    mine.map((m: { id: string }) => m.id),
  );
  const view = (await h.member.get('/api/v1/providers/custom')).providers[0];
  assert.deepEqual(
    [view.household, view.baseUrl, view.key],
    [true, undefined, undefined],
    'a member sees neither the address nor the key',
  );
  const memberBot = h.runtime.createBot({ name: 'Member gateway', provider: id, model: GROK }, B);
  const memberChat = await h.runtime.createChat(memberBot.id, 'Chat', null, B);
  const before = h.remote.state.requests.length;
  await h.send(B, memberChat.id, 'hello from B');
  assert.ok(h.remote.state.requests.length > before);
  assert.deepEqual(
    h.runtime.store.db
      .prepare(
        "SELECT account, json_extract(meta,'$.via') AS via FROM cost_events WHERE source='custom_model' AND chatId=?",
      )
      .all(memberChat.id)
      .map((r) => [r.account, r.via]),
    [[B, 'owner']],
  );
  assert.equal(
    (await h.owner.post('/api/v1/household/sharing', { service: id, enabled: false })).status,
    200,
  );
  const sent = h.remote.state.requests.length;
  await assert.rejects(h.send(B, memberChat.id, 'again'), /can’t use/);
  assert.equal(h.remote.state.requests.length, sent);
});

test('the filter keeps a forbidden model out of the catalogue and refuses a bot pinned to it before anything is sent', async (t) => {
  const FORBIDDEN = 'gpt-6-sol';
  const h = await household(t);
  const created = await h.owner.post('/api/v1/providers/custom', form(h.remote, { filter: '' }));
  const { id } = created.body;
  assert.ok(
    created.body.models.some((m: { id: string }) => m.id === FORBIDDEN),
    'with no filter every model is listed',
  );
  const bot = h.runtime.createBot({ name: 'Pinned' });
  await h.owner.post('/api/v1/preferences/change', {
    botId: bot.id,
    setting: 'model',
    value: { provider: id, model: FORBIDDEN },
  });
  const chat = await h.runtime.createChat(bot.id);

  const narrowed = await h.owner.post(`/api/v1/providers/custom/${id}/filter`, {
    filter: ['openrouter/*', 'ollama/*'],
  });
  assert.ok(!narrowed.body.models.some((m: { id: string }) => m.id === FORBIDDEN));
  assert.ok(
    !(await h.owner.get('/api/state')).models.some((m: { id: string }) => m.id === FORBIDDEN),
  );
  await assert.rejects(h.send('owner', chat.id, 'hello'), /gpt-6-sol.*Nothing was sent/);
  assert.equal(h.remote.state.requests.length, 0, 'nothing reached the provider');
  assert.equal(
    (await h.owner.post(`/api/v1/providers/custom/${id}/models`, { model: FORBIDDEN })).status,
    400,
  );
  assert.equal(
    (
      await h.owner.post('/api/v1/preferences/change', {
        botId: bot.id,
        setting: 'model',
        value: { provider: id, model: FORBIDDEN },
      })
    ).status,
    400,
  );

  assert.deepEqual(parseFilter('openrouter/*, ollama/*'), ['openrouter/*', 'ollama/*']);
  assert.throws(() => parseFilter('*'), /Leave the filter empty/);
  assert.equal(matchesFilter(['openrouter/*'], 'openrouter/x'), true);
  assert.equal(matchesFilter(['openrouter/*'], 'openrouterx/y'), false);
  assert.equal(matchesFilter(['gpt-6-luna'], 'gpt-6-luna-pro'), false);
});

test('a server without /models takes typed model ids, and a typed id must match the filter', async (t) => {
  const h = await household(t);
  const down = await fakeOpenAICompatible({ listModels: false });
  t.after(() => down.close());
  const refused = await h.owner.post('/api/v1/providers/custom', form(down));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error.message, /Add the model ids by hand/);
  const typed = await h.owner.post('/api/v1/providers/custom', form(down, { models: [GROK] }));
  assert.deepEqual(
    typed.body.models.map((m: { id: string; manual: boolean }) => [m.id, m.manual]),
    [[GROK, true]],
  );
  assert.equal(
    (
      await h.owner.post(
        '/api/v1/providers/custom',
        form(down, { name: 'Another', models: [LUNA] }),
      )
    ).status,
    400,
  );
});

test('custom provider model definitions enable reasoning effort for reasoning-capable models', () => {
  const row = {
    provider: 'custom:local',
    model: 'x',
    vision: 0,
    contextWindow: 128_000,
    manual: 0,
    enabled: 1,
    listed: 1,
    updated: 1,
  };
  for (const id of [
    'gpt-5',
    'o3-mini',
    'claude-sonnet-4',
    'deepseek-r1',
    'openrouter/deepseek/deepseek-v4.1-flash-1214',
    'gemini-2.5-pro',
  ]) {
    const model = customProvidersModelOf('custom:local', id, { ...row, model: id });
    assert.equal(model?.reasoning, true, id);
    assert.equal(model?.compat?.supportsReasoningEffort, true, id);
  }
  const large = customProvidersModelOf(
    'custom:local',
    'openrouter/deepseek/deepseek-v4.1-flash-1214',
    {
      ...row,
      model: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
      contextWindow: 1_048_576,
    },
  );
  assert.equal(large?.maxTokens, 32_768);
  const plain = customProvidersModelOf('custom:local', 'llama-3.3-70b', {
    ...row,
    model: 'llama-3.3-70b',
  });
  assert.equal(plain?.reasoning, false);
  assert.equal(plain?.compat?.supportsReasoningEffort, false);
});

test('a new custom provider returning more than eight models enables the first eight immediately', async (t) => {
  const many = Array.from(
    { length: 12 },
    (_, index) => `model-${String(index + 1).padStart(2, '0')}`,
  );
  const remote = await fakeOpenAICompatible({ models: many });
  t.after(() => remote.close());
  const h = await household(t);
  const created = await h.owner.post(
    '/api/v1/providers/custom',
    form(remote, { name: 'Large gateway', filter: '' }),
  );
  assert.equal(created.status, 201);
  const enabled = created.body.models.filter((m: { enabled: boolean }) => m.enabled);
  assert.equal(enabled.length, 8);
  const stateModels = (await h.owner.get('/api/state')).models.filter(
    (m: { provider: string }) => m.provider === created.body.id,
  );
  assert.equal(stateModels.length, 8);
});

test('refreshing a custom provider preserves previously known vision and contextWindow when /v1/models omits them', async (t) => {
  const remote = await fakeOpenAICompatible({ models: ['gateway/deepseek-v4.1-flash-1214'] });
  t.after(() => remote.close());
  const h = await household(t);
  const created = await h.owner.post(
    '/api/v1/providers/custom',
    form(remote, { name: 'Gateway', filter: '' }),
  );
  assert.equal(created.status, 201);
  const providerId = created.body.id as string;
  h.runtime.store.db
    .prepare(
      'UPDATE custom_provider_models SET vision=1, contextWindow=1048576 WHERE provider=? AND model=?',
    )
    .run(providerId, 'gateway/deepseek-v4.1-flash-1214');

  const refreshed = await h.owner.post(`/api/v1/providers/custom/${providerId}/refresh`, {});
  assert.equal(refreshed.status, 200);
  const row = h.runtime.store.db
    .prepare(
      'SELECT vision, contextWindow FROM custom_provider_models WHERE provider=? AND model=?',
    )
    .get(providerId, 'gateway/deepseek-v4.1-flash-1214') as {
    vision: number | null;
    contextWindow: number | null;
  };
  assert.equal(row.vision, 1);
  assert.equal(row.contextWindow, 1_048_576);
});
