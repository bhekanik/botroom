import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { canonicalModel, sameModelRoutes } from '../../server/models/model-identity.ts';
import { meteredModels } from '../../server/models/metered-models.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import {
  fakeOpenRouter,
  scriptedOpenRouter,
  LIVE,
  KEY_A,
  KEY_B,
} from '../support/openrouter-fixture.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { ModelCallOptions, ModelRef, ModelSet, PiModel } from '../../server/models/index.ts';
import type { ModelAttemptInput } from '../../server/models/model-fallback.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
type Metering = Parameters<typeof meteredModels>[1];
type Call = {
  provider: string;
  id: string;
  apiKey: string | undefined;
  input: string;
  step: number;
  credentialOwner: string | null;
};
type Plan = { error?: string; text?: string; tool?: [name: string, args: JsonObject] };
type Script = { current: (call: Call) => Plan | null | undefined };
type Household = Awaited<ReturnType<typeof build>>;
type Client = Household['owner'];
type Part = { type: string; text: string };
type Said = {
  role: string;
  provider: string;
  model: string;
  stopReason: string;
  errorMessage: string;
  content: [Part, ...Part[]];
};

const B = 'account:b-account';
const LUNA: Choice = {
  provider: 'openai',
  id: 'gpt-6-luna',
  name: 'GPT-6 Luna',
  input: ['text', 'image'],
};
const CODEX_LUNA = fake<Choice>({
  provider: 'openai-codex',
  id: 'gpt-6-luna',
  name: 'GPT-6 Luna',
  input: ['text', 'image'],
});
const SOL61: Choice = {
  provider: 'openai',
  id: 'gpt-6.1-sol',
  name: 'GPT-6.1 Sol',
  input: ['text', 'image'],
};
const CODEX_SOL61 = fake<Choice>({
  provider: 'openai-codex',
  id: 'gpt-6.1-sol',
  name: 'GPT-6.1 Sol',
  input: ['text', 'image'],
});
const SOL = fake<Choice>({
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text', 'image'],
});
const ROUTER_LUNA = 'openai/gpt-6-luna';
const ROUTER_SOL61 = 'openai/gpt-6.1-sol';
const OUT_OF_QUOTA = 'You have hit your ChatGPT usage limit (plus plan). Try again in ~120 min.';

const router = (id: string, extra = {}) => {
  const entry = LIVE.find((e) => e.id === id);
  return {
    provider: 'openrouter',
    id,
    name: entry ? (entry.name as string).replace(/^[^:]+: /, '') : id,
    canonicalSlug: entry?.canonical_slug ?? null,
    payPerUse: true,
    ...extra,
  };
};

test('identity: only confirmed evidence makes another provider’s entry the same model', () => {
  const usable = [
    LUNA,
    SOL,
    router('openai/gpt-6-sol'),
    router(ROUTER_LUNA),
    CODEX_LUNA,
    router('x-ai/grok-4.7'),
  ].map((m) => ({ payPerUse: false, ...m }));
  assert.deepEqual(sameModelRoutes(LUNA, usable), [
    { provider: 'openai-codex', model: 'gpt-6-luna' },
    { provider: 'openrouter', model: ROUTER_LUNA },
  ]);
  for (const entry of [
    { provider: 'openrouter', id: ROUTER_LUNA },
    { provider: 'openrouter', id: ROUTER_LUNA, canonicalSlug: 'openai/gpt-6-sol-20260922' },
    {
      provider: 'openrouter',
      id: 'openai/gpt-6-luna:batch',
      canonicalSlug: 'openai/gpt-6-luna-20260922',
    },
    {
      provider: 'openrouter',
      id: '~openai/gpt-luna-latest',
      canonicalSlug: '~openai/gpt-luna-latest',
    },
    { provider: 'ollama', id: 'gpt-6-luna' },
  ])
    assert.equal(canonicalModel(entry), null, JSON.stringify(entry));
  assert.deepEqual(
    sameModelRoutes(LUNA, [
      router(ROUTER_LUNA),
      router(ROUTER_LUNA, { name: 'GPT-6 Luna' }),
      CODEX_LUNA,
    ]),
    [{ provider: 'openai-codex', model: 'gpt-6-luna' }],
  );
  assert.deepEqual(sameModelRoutes(LUNA, [router(ROUTER_LUNA, { name: 'GPT-6 Luna Pro' })]), []);
});

function loop({
  routes = [],
  chain = [],
  fail = () => null,
  routesThrow = false,
  onLookup = () => {},
}: {
  routes?: ModelRef[];
  chain?: ModelRef[];
  fail?: (model: PiModel, n: number, options: ModelCallOptions) => string | null;
  routesThrow?: boolean;
  onLookup?: () => unknown;
} = {}) {
  const db = new DatabaseSync(':memory:');
  const rows: (ModelAttemptInput & { runId: unknown })[] = [],
    calls: string[] = [],
    costs: unknown[] = [];
  const ledger = {
    attempts: (runId: unknown) => rows.filter((r) => r.runId === runId),
    record: (runId: string | null | undefined, row: ModelAttemptInput) => {
      rows.push({ failure: null, ...row, runId });
      return rows.length;
    },
  };
  const piModel = (ref: ModelRef) =>
    fake<PiModel>({
      provider: ref.provider,
      id: ref.model,
      api: 'openai-responses',
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  const fallback = fake<NonNullable<Metering['fallback']>>({
    ledger,
    chain: () => chain,
    name: (_account, ref) => ref.model,
    changed: () => {},
    resolve: (_account, ref) => ({ model: piModel(ref) }),
    routes: async () => {
      await onLookup();
      if (routesThrow) throw new Error('lookup fault');
      return routes;
    },
  });
  const models = fake<ModelSet>({
    streamSimple: (model, _context, options = {}) => {
      calls.push(`${model.provider}:${model.id}`);
      const stream = createAssistantMessageEventStream();
      const base: Pick<
        AssistantMessage,
        'role' | 'api' | 'provider' | 'model' | 'timestamp' | 'usage'
      > = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      const error = fail(model, calls.length, options);
      queueMicrotask(() => {
        if (error) {
          const message: AssistantMessage = {
            ...base,
            content: [],
            stopReason: 'error',
            errorMessage: error,
          };
          stream.push({ type: 'error', reason: 'error', error: message });
          stream.end(message);
          return;
        }
        const message: AssistantMessage = {
          ...base,
          content: [{ type: 'text', text: 'ok' }],
          stopReason: 'stop',
        };
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    },
  });
  const openrouter = fake<Metering['openrouter']>(scriptedOpenRouter(() => 'sk-or-requester'));
  const metered = meteredModels(models, {
    db,
    requestOf: () => ({ account: 'requester', runId: 'run-1', chatId: 'chat-1', botId: 'bot-1' }),
    openrouter,
    costs: { record: (row: unknown) => costs.push(row) } as unknown as Metering['costs'],
    fallback,
  });
  metered.bindSession('session-1', 'chat-1');
  const call = async (
    ref: ModelRef = { provider: 'openai', model: 'gpt-6-luna' },
    options: ModelCallOptions = {},
  ) =>
    metered
      .streamSimple(piModel(ref), { messages: [] }, { sessionId: 'session-1', ...options })
      .result();
  return { call, calls, rows };
}
const CODEX = { provider: 'openai-codex', model: 'gpt-6-luna' };

test('a sealed input guard survives route discovery and never reaches a provider', async () => {
  let entered!: (value?: unknown) => void,
    release!: (value?: unknown) => void,
    current = true;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const h = loop({
    routes: [CODEX],
    onLookup: async () => {
      entered();
      await waiting;
    },
    fail: (_model, _n, options) => {
      assert.equal(
        Object.hasOwn(options, 'assertCurrent'),
        false,
        'host authority is consumed by metering',
      );
      return OUT_OF_QUOTA;
    },
  });
  const pending = h.call(undefined, {
    assertCurrent: () => {
      if (!current) throw new Error('Private input scope changed.');
    },
  });
  await started;
  current = false;
  release();
  const result = await pending;
  assert.equal(result.stopReason, 'error');
  assert.match(result.errorMessage!, /Private input scope changed/);
  assert.deepEqual(
    h.calls,
    ['openai:gpt-6-luna'],
    'the fallback never receives the stale private context',
  );
});

test('loop: a request is reported as never sent only when no route opened a stream', async () => {
  const REFUSED = 'Your overall monthly limit of $1.00 is used up.';
  const turn = async (fail: NonNullable<Parameters<typeof loop>[0]>['fail'], stop = false) => {
    let neverSent = 0;
    const h = loop({ routes: [CODEX], fail });
    const result = await h.call(undefined, {
      neverSent: () => neverSent++,
      ...(stop ? { signal: AbortSignal.abort() } : {}),
    });
    return { neverSent, calls: h.calls.length, stopReason: result.stopReason };
  };
  assert.deepEqual(
    await turn((_model, n, options) => {
      assert.equal(Object.hasOwn(options, 'neverSent'), false);
      if (n > 1) throw new Error(REFUSED);
      return OUT_OF_QUOTA;
    }),
    { neverSent: 0, calls: 2, stopReason: 'error' },
    'the first route may have run, so a refusal on the second settles nothing',
  );
  assert.deepEqual(
    await turn(() => {
      throw new Error(REFUSED);
    }),
    { neverSent: 1, calls: 2, stopReason: 'error' },
  );
  assert.deepEqual(await turn(() => OUT_OF_QUOTA, true), {
    neverSent: 1,
    calls: 0,
    stopReason: 'aborted',
  });
});

test('loop: one turn sends at most six requests, however many routes the model has, and records why it stopped', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({
    provider: `route-${i}`,
    model: 'gpt-6-luna',
  }));
  const capped = loop({
    routes: many,
    chain: [{ provider: 'openai', model: 'a' }],
    fail: () => '503 Service Unavailable',
  });
  await capped.call();
  assert.equal(capped.calls.length, 6);
  assert.deepEqual(capped.rows.at(-1), {
    provider: 'route-5',
    model: 'gpt-6-luna',
    outcome: 'skipped',
    failure: 'attempt_limit',
    runId: 'run-1',
  });
});

function scripted(calls: Call[], script: Script, credentialOwner: string | null = null) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openaiCodexProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    const stream = createAssistantMessageEventStream();
    const base: Pick<AssistantMessage, 'role' | 'api' | 'provider' | 'model' | 'timestamp'> = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const zero = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const raw = context.messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const step = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult').length;
    const call = {
      provider: model.provider,
      id: model.id,
      apiKey: options.apiKey,
      input,
      step,
      credentialOwner,
    };
    calls.push(call);
    const plan = script.current(call) ?? { text: 'Done.' };
    const usage = {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(model, usage);
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage } });
      if (plan.error) {
        const message: AssistantMessage = {
          ...base,
          content: [],
          stopReason: 'error',
          errorMessage: plan.error,
          usage: zero,
        };
        stream.push({ type: 'error', reason: 'error', error: message });
        stream.end(message);
        return;
      }
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content: plan.tool
          ? [{ type: 'toolCall', id: randomUUID(), name: plan.tool[0], arguments: plan.tool[1] }]
          : [{ type: 'text', text: plan.text! }],
        stopReason: plan.tool ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

const original = { log: console.log, error: console.error, warn: console.warn };
before(() => {
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
});
const households = new Map<string, ReturnType<typeof build>>();
after(async () => {
  Object.assign(console, original);
  for (const slot of households.values()) await (await slot).close();
});

async function build({
  choices,
  isolated,
  memberSignedIn,
}: {
  choices: Choice[];
  isolated: boolean;
  memberSignedIn: boolean;
}) {
  const calls: Call[] = [],
    script: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-routes-'));
  const remote = fakeOpenRouter();
  const runtime = await createRuntime(dir, {
    models: scripted(calls, script),
    modelChoices: choices,
    ...(isolated
      ? {
          subscriptionAccount: (account: string) => ({
            models: scripted(calls, script, account),
            choices: () => (account === B && !memberSignedIn ? [] : choices),
          }),
        }
      : {}),
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: remote.fetch },
  });
  for (const service of ['openrouter', 'chatgpt']) runtime.credentials.setShared(service, false);
  if (isolated) await runtime.subscriptions.load(B);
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
  const owner = as('bk'),
    partner = as('b-account');
  const send = async (account: string, chatId: string, text: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  const chain = async (client: typeof owner, models: unknown[]) => {
    const current = (await client.get('/api/state')).modelFallback;
    const result = await client.post('/api/v1/model-fallback', {
      models,
      expectedRevision: current.revision,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  const sameModel = async (client: typeof owner, value: unknown) => {
    const current = (await client.get('/api/state')).modelFallback.sameModel;
    return client.post('/api/v1/model-fallback/same-model', {
      sameModel: value,
      expectedRevision: current.revision,
    });
  };
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { runtime, calls, script, remote, owner, partner, send, chain, sameModel, close, mark: 0 };
}

const spent = (h: Household, sql: string) =>
  h.runtime.store.db.prepare(
    sql.replace('cost_events WHERE', `cost_events WHERE rowid>${h.mark} AND`),
  );

async function reset(h: Household) {
  const db = h.runtime.store.db;
  for (const table of [
    'route_limits',
    'model_routes',
    'model_fallback',
    'openrouter_settings',
    'cost_caps',
    'account_job_models',
    'model_settings',
    'provider_keys',
    'preference_audit',
  ])
    db.exec(`DELETE FROM ${table}`);
  db.exec("UPDATE bots SET name = name || ' #' || id");
  h.runtime.openrouter.cache.clear();
  h.mark = (
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM cost_events').get() as { n: number }
  ).n;
  h.calls.length = 0;
  h.script.current = () => undefined;
}

async function household(
  t: TestContext,
  {
    choices = [LUNA, SOL61, SOL],
    isolated = false,
    memberSignedIn = true,
    own = false,
  }: { choices?: Choice[]; isolated?: boolean; memberSignedIn?: boolean; own?: boolean } = {},
) {
  if (own) {
    const h = await build({ choices, isolated, memberSignedIn });
    t.after(h.close);
    return h;
  }
  const key = JSON.stringify([choices.map((c) => c.id), isolated, memberSignedIn]);
  let h: Household | null | undefined = await households.get(key);
  if (h && h.runtime.store.bots().length >= 28) {
    households.delete(key);
    await h.close();
    h = null;
  }
  if (!h) {
    const slot = build({ choices, isolated, memberSignedIn });
    households.set(key, slot);
    h = await slot;
  }
  await reset(h);
  return h;
}
const attempts = (h: Household, chatId: string) =>
  h.runtime.modelFallback
    .attempts(h.runtime.store.latestRun(chatId)!.id)
    .map((r) => [r.provider, r.model, r.outcome, r.failure]);
const reply = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries
    .flatMap((e) => e.model || [])
    .findLast((m) => m.role === 'assistant') as Said;

test('BK’s case: the subscription is out of quota, OpenRouter’s GPT-6.1 Sol answers, the list is untouched', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.chain(h.owner, [{ provider: 'openai', model: 'gpt-6-sol' }]);
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = (call) => (call.provider === 'openai' ? { error: OUT_OF_QUOTA } : undefined);
  assert.equal((await h.send('owner', chat.id, 'plan my week')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.id, c.apiKey]),
    [
      ['openai', 'gpt-6.1-sol', undefined],
      ['openrouter', ROUTER_SOL61, KEY_A],
    ],
  );
  assert.deepEqual(attempts(h, chat.id), [
    ['openai', 'gpt-6.1-sol', 'failed', 'quota'],
    ['openrouter', ROUTER_SOL61, 'answered', null],
  ]);
  const answered = await reply(h, chat.id);
  assert.deepEqual(
    [answered.provider, answered.model, answered.content[0].text],
    ['openrouter', ROUTER_SOL61, 'Done.'],
  );
  const run = h.runtime.store.latestRun(chat.id)!;
  const paid = h.runtime.store.db
    .prepare(
      "SELECT account, pricing, amountMicros, meta FROM cost_events WHERE runId=? AND source='openrouter'",
    )
    .all(run.id) as { account: string; pricing: string; amountMicros: number; meta: string }[];
  assert.equal(paid.length, 1);
  assert.deepEqual(
    [
      paid[0]!.account,
      paid[0]!.pricing,
      JSON.parse(paid[0]!.meta).route,
      JSON.parse(paid[0]!.meta).fallback,
    ],
    ['owner', 'metered', 'openrouter', false],
  );
  assert.ok(paid[0]!.amountMicros > 0, 'priced at OpenRouter’s rate');
  const snapshot = (await h.owner.get(`/api/state?chat=${chat.id}`)).chats.find(
    (c: { id: string }) => c.id === chat.id,
  );
  assert.deepEqual(
    snapshot.modelAttempts.map((a: { provider: string; outcome: string }) => [
      a.provider,
      a.outcome,
    ]),
    [
      ['openai', 'failed'],
      ['openrouter', 'answered'],
    ],
  );
  assert.deepEqual(
    [h.runtime.store.bot(bot.id).provider, h.runtime.store.bot(bot.id).model],
    ['openai', 'gpt-6.1-sol'],
  );
});

test('a used-up route is skipped on later turns until its reset time, but still tried when nothing else can answer; an answer clears it', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = (call) => (call.provider === 'openai' ? { error: OUT_OF_QUOTA } : undefined);
  const before = Date.now();
  assert.equal((await h.send('owner', chat.id, 'first')).status, 'done');
  const limit = h.runtime.store.db.prepare('SELECT * FROM route_limits').all() as {
    account: string;
    provider: string;
    model: string;
    until: number;
  }[];
  assert.deepEqual(
    limit.map((r) => [r.account, r.provider, r.model]),
    [['owner', 'openai', 'gpt-6.1-sol']],
  );
  assert.ok(
    limit[0]!.until - before >= 120 * 60_000 && limit[0]!.until - Date.now() <= 120 * 60_000,
  );
  h.calls.length = 0;
  assert.equal((await h.send('owner', chat.id, 'second')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.id]),
    [['openrouter', ROUTER_SOL61]],
    'no request to the used-up route',
  );
  assert.deepEqual(attempts(h, chat.id), [
    ['openai', 'gpt-6.1-sol', 'skipped', 'quota'],
    ['openrouter', ROUTER_SOL61, 'answered', null],
  ]);
  h.runtime.openrouter.removeKey('owner');
  h.calls.length = 0;
  await h.send('owner', chat.id, 'third');
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.id]),
    [['openai', 'gpt-6.1-sol']],
    'never blocked outright: with no other route the request goes as before',
  );
  h.runtime.store.db.prepare('UPDATE route_limits SET until=?').run(Date.now() - 1);
  h.script.current = () => undefined;
  h.calls.length = 0;
  assert.equal((await h.send('owner', chat.id, 'fourth')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.id]),
    [['openai', 'gpt-6.1-sol']],
  );
  assert.equal(
    (h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM route_limits').get() as { n: number }).n,
    0,
  );
});

test('turning same-model routes off sends a failure straight to the list, for that account only', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  const off = await h.sameModel(h.owner, false);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  await h.chain(h.owner, [{ provider: 'openai', model: 'gpt-6-sol' }]);
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  h.script.current = (call) =>
    call.provider === 'openai' && call.id === 'gpt-6.1-sol' ? { error: OUT_OF_QUOTA } : undefined;
  const mine = await h.runtime.createChat(bot.id);
  assert.equal((await h.send('owner', mine.id, 'mine')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'gpt-6-sol'],
    'straight to the list, as before',
  );
  h.calls.length = 0;
  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(bot.id, B, 'owner', Date.now());
  const theirs = await h.runtime.createChat(bot.id, '', null, B);
  assert.equal((await h.send(B, theirs.id, 'theirs')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.id, c.apiKey]),
    [
      ['gpt-6.1-sol', undefined],
      [ROUTER_SOL61, KEY_B],
    ],
    'B’s setting is B’s own',
  );
});

test('the requester’s own keys only: no OpenRouter key means no paid route, and never another account’s key', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const bot = h.runtime.createBot({ name: 'Shared', provider: 'openai', model: 'gpt-6.1-sol' });
  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(bot.id, B, 'owner', Date.now());
  const chat = await h.runtime.createChat(bot.id, '', null, B);
  h.script.current = (call) => (call.provider === 'openai' ? { error: OUT_OF_QUOTA } : undefined);
  const result = await h.send(B, chat.id, 'from B without a key');
  assert.notEqual(result.status, 'done');
  assert.ok(h.calls.every((c) => c.provider === 'openai' && c.apiKey === undefined));
  assert.equal(
    (
      spent(h, "SELECT COUNT(*) AS n FROM cost_events WHERE source='openrouter'").get() as {
        n: number;
      }
    ).n,
    0,
  );
});

test('delegated work uses the root requester’s routes and key', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const teammate = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(lead.id, B, 'owner', Date.now());
  const chat = await h.runtime.createChat(lead.id, '', null, B);
  h.runtime.store.db
    .prepare('INSERT INTO bot_shares VALUES (?,?,?,?)')
    .run(teammate.id, B, 'owner', Date.now());
  h.script.current = (call) => {
    if (call.provider === 'openai' && call.id === 'gpt-6.1-sol') return { error: OUT_OF_QUOTA };
    if (call.input.includes('ask PA') && call.step === 0)
      return { tool: ['message_bot', { bot: 'PA', message: 'Plan Saturday' }] };
    return undefined;
  };
  assert.equal((await h.send(B, chat.id, 'ask PA to plan')).status, 'done');
  const routed = h.calls.filter((c) => c.provider === 'openrouter');
  assert.deepEqual(
    routed.map((c) => [c.id, c.apiKey]),
    [[ROUTER_SOL61, KEY_B]],
    'B’s key, never the owner’s',
  );
  const child = h.runtime.store.chats().find((c) => c.parentId === chat.id)!;
  assert.deepEqual(
    attempts(h, child.id).map((a) => [a[0], a[2]]),
    [
      ['openai', 'failed'],
      ['openrouter', 'answered'],
    ],
  );
  assert.equal(
    spent(h, "SELECT DISTINCT account FROM cost_events WHERE source='openrouter'")
      .all()
      .map((r) => r.account)
      .join(),
    B,
  );
});

test('subscription routes come before pay-per-use, and a route removed between attempts is skipped', async (t) => {
  const h = await household(t, { choices: [SOL61, CODEX_SOL61, SOL] });
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = (call) => {
    if (call.provider === 'openai-codex') {
      const slot = h.runtime.openrouter.cache.get('owner')!;
      slot.list = {
        curated: slot.list!.curated.filter((m) => m.id !== ROUTER_SOL61),
        others: slot.list!.others.filter((m) => m.id !== ROUTER_SOL61),
      };
    }
    return call.id === 'gpt-6.1-sol' ? { error: OUT_OF_QUOTA } : undefined;
  };
  assert.notEqual((await h.send('owner', chat.id, 'plan')).status, 'done');
  assert.ok(
    h.calls.every((c) => c.provider !== 'openrouter'),
    'never sent to OpenRouter once it stopped offering Astra',
  );
  assert.deepEqual(
    h.calls.slice(0, 2).map((c) => `${c.provider}:${c.id}`),
    ['openai:gpt-6.1-sol', 'openai-codex:gpt-6.1-sol'],
  );
  assert.deepEqual(attempts(h, chat.id), [
    ['openai', 'gpt-6.1-sol', 'failed', 'quota'],
    ['openai-codex', 'gpt-6.1-sol', 'failed', 'quota'],
    ['openrouter', ROUTER_SOL61, 'skipped', 'not_offered'],
  ]);
});

test('admission: a chosen route that can’t start is skipped without a request when the same model can run elsewhere', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: 0.01 });
  h.runtime.costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: 'openrouter/x-ai/grok-4.7',
    amountMicros: 10_000,
    pricing: 'metered',
  });
  const paid = h.runtime.createBot({ name: 'Paid', provider: 'openrouter', model: ROUTER_SOL61 });
  const chat = await h.runtime.createChat(paid.id);
  assert.equal((await h.send('owner', chat.id, 'over the cap')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => `${c.provider}:${c.id}`),
    ['openai:gpt-6.1-sol'],
  );
  assert.deepEqual(attempts(h, chat.id), [
    ['openrouter', ROUTER_SOL61, 'skipped', 'cap'],
    ['openai', 'gpt-6.1-sol', 'answered', null],
  ]);

  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: null });
  h.calls.length = 0;
  const astraIndex = h.runtime.models.findIndex(
    (m) => m.provider === 'openai' && m.id === 'gpt-6.1-sol',
  );
  const [removed] = h.runtime.models.splice(astraIndex, 1);
  t.after(() => h.runtime.models.splice(astraIndex, 0, removed!));
  const own = h.runtime.createBot({ name: 'Own', provider: 'openrouter', model: ROUTER_SOL61 });
  h.runtime.store.db
    .prepare('UPDATE bots SET provider=?, model=? WHERE id=?')
    .run('openai', 'gpt-6.1-sol', own.id);
  const second = await h.runtime.createChat(own.id);
  assert.equal((await h.send('owner', second.id, 'signed out')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => `${c.provider}:${c.id}`),
    [`openrouter:${ROUTER_SOL61}`],
    'the signed-out route is never sent',
  );
  assert.deepEqual(attempts(h, second.id), [
    ['openai', 'gpt-6.1-sol', 'skipped', 'not_offered'],
    ['openrouter', ROUTER_SOL61, 'answered', null],
  ]);

  await h.sameModel(h.owner, false);
  await assert.rejects(
    h.runtime.submit(second.id, 'no route', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    }),
    /Choose a subscription-backed model/,
  );
});

const HAIKU = 'anthropic/claude-haiku-5.5';
const background = async (client: Client) => (await client.get('/api/state')).backgroundModels;
const chooseBackground = async (client: Client, job: string, value: unknown) => {
  const current = await background(client);
  return client.post(`/api/v1/background-models/${job}`, {
    value,
    expectedRevision: current[job].revision,
  });
};

test('background models: B’s dream runs on B’s own Haiku 5.5 choice, on B’s key, billed to B; the owner’s jobs never see it', async (t) => {
  const h = await household(t, { isolated: true });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  const chosen = await chooseBackground(h.partner, 'dream', {
    provider: 'openrouter',
    model: HAIKU,
  });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
  const view = (await background(h.partner)).dream;
  assert.deepEqual(
    [view.chosen, view.inherited, view.skip, view.model?.id],
    [{ provider: 'openrouter', model: HAIKU }, false, null, HAIKU],
  );

  const bot = h.runtime.createBot({ name: 'B bot', provider: 'openai', model: 'gpt-6.1-sol' }, B);
  const chat = await h.runtime.createChat(bot.id, '', null, B);
  h.script.current = () => ({ text: '{"notes":[],"reason":"nothing new"}' });
  const signal = new AbortController().signal;
  await h.runtime.dream.generate({ input: {}, signal, cost: { botId: bot.id, chatId: chat.id } });
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.id, c.apiKey]),
    [['openrouter', HAIKU, KEY_B]],
  );
  assert.deepEqual(
    spent(h, "SELECT kind, account FROM cost_events WHERE source='openrouter'")
      .all()
      .map((r) => [r.kind, r.account]),
    [['dreaming', B]],
  );

  h.calls.length = 0;
  const own = h.runtime.createBot({ name: 'Mine', provider: 'openai', model: 'gpt-6.1-sol' });
  const ownChat = await h.runtime.createChat(own.id);
  await h.runtime.dream.generate({
    input: {},
    signal,
    cost: { botId: own.id, chatId: ownChat.id },
  });
  assert.deepEqual(
    h.calls.map((c) => [c.provider, c.apiKey]),
    [['openai', undefined]],
  );
  assert.notEqual((await background(h.owner)).dream.chosen?.model, HAIKU);
});

test('background models: included models need your own sign-in, and nobody undoes another person’s choice', async (t) => {
  const h = await household(t, { isolated: true, memberSignedIn: false });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  const included = await chooseBackground(h.partner, 'dream', {
    provider: 'openai',
    model: 'gpt-6-luna',
  });
  assert.equal(included.status, 400);
  const mine = await chooseBackground(h.owner, 'understanding', {
    provider: 'openai',
    model: 'gpt-6-sol',
  });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const undo = await h.partner.post('/api/v1/background-models/understanding/undo', {
    id: mine.body.revision,
    expectedRevision: mine.body.revision,
  });
  assert.equal(undo.status, 400);
  assert.deepEqual((await background(h.owner)).understanding.chosen, {
    provider: 'openai',
    model: 'gpt-6-sol',
  });
});

test('background models: Automatic runs a member without a plan on the same model through their own key, and their recap and dream are billed to them', async (t) => {
  const h = await household(t, { isolated: true, memberSignedIn: false });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  const view = (await background(h.partner)).dream;
  assert.deepEqual([view.chosen, view.skip], [null, 'not_offered']);
  assert.equal(view.model?.id, ROUTER_LUNA);
  const bot = h.runtime.createBot({ name: 'Member', provider: 'openai', model: SOL61.id }, B);
  const chat = await h.runtime.createChat(bot.id, '', null, B);
  h.script.current = () => ({ text: '{"notes":[],"reason":"nothing new"}' });
  await h.runtime.dream.generate({ input: {}, cost: { chatId: chat.id, botId: bot.id } });
  assert.deepEqual(
    h.calls.map((call) => [call.provider, call.id, call.apiKey]),
    [['openrouter', ROUTER_LUNA, KEY_B]],
  );
  assert.deepEqual(h.runtime.recaps.model(chat.id), { provider: 'openai', model: LUNA.id });
});

test('background models: a signed-in member uses their own subscription, and expiry never borrows the owner’s', async (t) => {
  const h = await household(t, { isolated: true, own: true });
  await h.partner.get('/api/state');
  assert.equal(
    (await chooseBackground(h.partner, 'dream', { provider: 'openai', model: LUNA.id })).status,
    200,
  );
  const bot = h.runtime.createBot({ name: 'Member', provider: 'openai', model: SOL61.id }, B);
  const chat = await h.runtime.createChat(bot.id, 'Private', null, B);
  h.script.current = () => ({ text: '{"notes":[],"reason":"nothing new"}' });
  const cost = { chatId: chat.id, botId: bot.id };
  await h.runtime.dream.generate({ input: {}, cost });
  assert.deepEqual(
    h.calls.map((call) => call.credentialOwner),
    [B],
  );
  assert.deepEqual(
    spent(h, "SELECT account, kind FROM cost_events WHERE source='subscription_model'")
      .all()
      .map((row) => [row.account, row.kind]),
    [[B, 'dreaming']],
  );
  h.runtime.subscriptions.expire(B, 'openai', h.runtime.subscriptions.entry(B)!.generation);
  h.calls.length = 0;
  await assert.rejects(
    h.runtime.dream.generate({ input: {}, cost }),
    (error: Error & { category?: string }) => error.category === 'model_unavailable',
  );
  assert.deepEqual(h.calls, []);
  assert.equal((await background(h.partner)).subscription, false);
  assert.equal((await background(h.owner)).subscription, true);
});

test('background models: monthly and overall limits apply only to the job owner', async (t) => {
  const h = await household(t, { isolated: true });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  await chooseBackground(h.partner, 'dream', { provider: 'openrouter', model: HAIKU });
  await h.chain(h.partner, [{ provider: 'openai', model: LUNA.id }]);
  const bot = h.runtime.createBot({ name: 'Member', provider: 'openai', model: SOL61.id }, B);
  const chat = await h.runtime.createChat(bot.id, 'Private', null, B);
  const cost = { botId: bot.id, chatId: chat.id };
  h.script.current = () => ({ text: '{"notes":[],"reason":"nothing new"}' });
  for (const kind of ['cap', 'overall_cap']) {
    h.runtime.store.db
      .prepare('INSERT OR REPLACE INTO openrouter_settings VALUES (?,?,?)')
      .run(B, kind === 'cap' ? 0 : null, Date.now());
    h.runtime.budgets.saveCap(B, '*', kind === 'overall_cap' ? 0 : null);
    h.calls.length = 0;
    await h.runtime.dream.generate({ input: {}, cost });
    assert.deepEqual(
      h.calls.map((call) => [call.provider, call.credentialOwner]),
      [['openai', B]],
    );
  }
  assert.equal(h.runtime.openrouter.capReached('owner'), false);
  assert.equal(h.runtime.budgets.overallReached('owner'), false);
  assert.equal(
    (
      spent(h, "SELECT COUNT(*) AS n FROM cost_events WHERE source='openrouter'").get() as {
        n: number;
      }
    ).n,
    0,
  );
});

test('background models: Stop during route lookup prevents a subsequent provider call', async (t) => {
  const h = await household(t, { isolated: true });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  await h.partner.get('/api/state');
  await chooseBackground(h.partner, 'dream', { provider: 'openai', model: LUNA.id });
  await h.chain(h.partner, [{ provider: 'openrouter', model: HAIKU }]);
  const bot = h.runtime.createBot({ name: 'Member', provider: 'openai', model: SOL61.id }, B);
  const chat = await h.runtime.createChat(bot.id, 'Private', null, B);
  h.script.current = () => ({ error: OUT_OF_QUOTA });
  let enter!: (value?: unknown) => void, release!: (value?: unknown) => void;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const catalog = h.runtime.openrouter.catalog.bind(h.runtime.openrouter);
  h.runtime.openrouter.catalog = async (...args) => {
    enter();
    await waiting;
    return catalog(...args);
  };
  t.after(() => {
    h.runtime.openrouter.catalog = catalog;
  });
  const controller = new AbortController();
  const pending = assert.rejects(
    h.runtime.dream.generate({
      input: {},
      signal: controller.signal,
      cost: { botId: bot.id, chatId: chat.id },
    }),
  );
  await entered;
  controller.abort();
  release();
  await pending;
  assert.deepEqual(
    h.calls.map((call) => [call.provider, call.credentialOwner]),
    [['openai', B]],
    'no second provider receives the captured input',
  );
});

test('background models: a deleted chat cannot fall back to the surviving bot’s owner', async (t) => {
  const h = await household(t);
  const bot = h.runtime.createBot({ name: 'Mine', provider: 'openai', model: SOL61.id });
  const chat = await h.runtime.createChat(bot.id);
  h.runtime.store.db.prepare('DELETE FROM chats WHERE id=?').run(chat.id);
  await assert.rejects(
    h.runtime.dream.generate({ input: {}, cost: { botId: bot.id, chatId: chat.id } }),
    (error: Error & { category?: string }) => error.category === 'model_unavailable',
  );
  assert.deepEqual(h.calls, []);
});
