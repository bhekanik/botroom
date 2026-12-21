import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { classifyModelFailure } from '../../server/models/model-fallback.ts';
import { createMeteredRouting } from '../../server/models/metered-routing.ts';
import type { PiModel } from '../../server/models/model-ref.ts';
import { fakeOpenRouter, KEY_A, KEY_B } from '../support/openrouter-fixture.ts';
import { v1 } from '../support/v1-data.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
type Call = {
  provider: string;
  id: string;
  apiKey: string | undefined;
  input: string;
  step: number;
};
type Plan = {
  error?: string;
  text?: string;
  tool?: [name: string, args: JsonObject];
  hang?: boolean;
};
type Script = { current: (call: Call) => Plan | null | undefined; hanging?: (call: Call) => void };
type Household = Awaited<ReturnType<typeof household>>;
type Part = { type: string; text: string };
type Said = {
  role: string;
  provider: string;
  model: string;
  stopReason: string;
  errorMessage: string;
  isError: boolean;
  content: [Part, ...Part[]];
};

const B = 'account:b-account';
const SOL61: Choice = {
  provider: 'openai',
  id: 'gpt-6.1-sol',
  name: 'GPT-6.1 Sol',
  input: ['text', 'image'],
};
const SOL = fake<Choice>({
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text', 'image'],
});
const ASTRA = fake<Choice>({
  provider: 'openai',
  id: 'gpt-6-astra',
  name: 'GPT-6 Astra',
  input: ['text', 'image'],
});
const GROK = 'x-ai/grok-4.7',
  HAIKU = 'anthropic/claude-haiku-5.5';
const OUT_OF_CREDITS =
  '429 {"error":{"type":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}';

function scripted(calls: Call[], script: Script) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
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
    const call = { provider: model.provider, id: model.id, apiKey: options.apiKey, input, step };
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
    const base: Pick<AssistantMessage, 'role' | 'api' | 'provider' | 'model' | 'timestamp'> = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const stream = createAssistantMessageEventStream();
    const fail = (content: AssistantMessage['content'], errorMessage: string | undefined) => {
      const message: AssistantMessage = {
        ...base,
        content,
        stopReason: 'error',
        errorMessage,
        usage: {
          ...usage,
          output: 0,
          totalTokens: 0,
          cost: { ...usage.cost, total: 0 },
        },
      };
      stream.push({ type: 'error', reason: 'error', error: message });
      stream.end(message);
    };
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage } });
      if (plan.hang) {
        const aborted = () => {
          const message: AssistantMessage = { ...base, content: [], stopReason: 'aborted', usage };
          stream.push({ type: 'error', reason: 'aborted', error: message });
          stream.end(message);
        };
        if (options.signal?.aborted) aborted();
        else options.signal?.addEventListener('abort', aborted, { once: true });
        script.hanging?.(call);
        return;
      }
      if (plan.error) return fail([], plan.error);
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

async function household(t: TestContext) {
  const calls: Call[] = [],
    script: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-fallback-'));
  const remote = fakeOpenRouter();
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const runtime = await createRuntime(dir, {
    models: scripted(calls, script),
    modelChoices: [SOL61, SOL, ASTRA],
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
  });
  const send = async (account: string, chatId: string, text: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  const owner = as('bk'),
    partner = as('b-account');
  const chain = async (who: string, models: unknown[]) => {
    const client = who === 'owner' ? owner : partner;
    const current = (await client.get('/api/state')).modelFallback;
    const result = await client.post('/api/v1/model-fallback', {
      models,
      expectedRevision: current.revision,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  return { dir, runtime, calls, script, remote, owner, partner, send, chain };
}
const attempts = (h: Household, chatId: string) =>
  h.runtime.modelFallback
    .attempts(h.runtime.store.latestRun(chatId)!.id)
    .map((r) => [r.provider, r.model, r.outcome, r.failure]);
const reply = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries
    .flatMap((e) => e.model || [])
    .findLast((m) => m.role === 'assistant') as Said;
const routerCalls = (calls: Call[]) => calls.filter((c) => c.provider === 'openrouter');

test('the classifier retries only failures another model can fix: never a refusal, an oversized context or an unknown error', () => {
  const table = [
    [
      '400 {"detail":"The \'gpt-6-luna\' model is not supported when using Codex with a ChatGPT account."}',
      'not_entitled',
      true,
    ],
    ['404 {"error":{"message":"No endpoints found for x-ai/grok-4.7."}}', 'unavailable', true],
    ['429 Rate limit reached for requests', 'rate_limit', true],
    ['Your request was flagged by our content policy.', 'refusal', false],
    [
      "This model's maximum context length is 128000 tokens. However, you requested about 200000 tokens.",
      'context',
      false,
    ],
    ['Something odd happened', 'unknown', false],
  ] as [string, string, boolean][];
  for (const [errorMessage, kind, nextModel] of table) {
    const found = classifyModelFailure({ stopReason: 'error', errorMessage });
    assert.deepEqual([found.kind, found.nextModel], [kind, nextModel], errorMessage);
  }
});

test('a retryable failure retries on the next model in the requester’s list; a non-retryable one does not', async (t) => {
  const h = await household(t);
  await h.chain('owner', [{ provider: 'openai', model: 'gpt-6-sol' }]);
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = (call) => (call.id === 'gpt-6.1-sol' ? { error: OUT_OF_CREDITS } : undefined);
  const result = await h.send('owner', chat.id, 'plan my week');
  assert.equal(result.status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'gpt-6-sol'],
  );
  assert.deepEqual(attempts(h, chat.id), [
    ['openai', 'gpt-6.1-sol', 'failed', 'credits'],
    ['openai', 'gpt-6-sol', 'answered', null],
  ]);
  const answered = await reply(h, chat.id);
  assert.deepEqual(
    [answered.provider, answered.model, answered.content[0].text],
    ['openai', 'gpt-6-sol', 'Done.'],
    'the reply records the model that answered',
  );
  assert.equal(
    (await h.runtime.monitor(chat.id)).entries
      .flatMap((e) => e.model || [])
      .filter((m) => m.errorMessage).length,
    0,
    'the failed attempt never reaches the transcript',
  );
  assert.equal(h.runtime.store.bot(bot.id).model, 'gpt-6.1-sol');

  h.calls.length = 0;
  h.script.current = (call) =>
    call.id === 'gpt-6.1-sol'
      ? { error: '400 {"error":{"type":"invalid_request_error","message":"Invalid schema"}}' }
      : undefined;
  const refused = await h.send('owner', chat.id, 'again please');
  assert.notEqual(refused.status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol'],
    'an invalid request is not the model’s fault: no retry',
  );
});

test('at most three models per turn, never one twice; a same-model route uses no model slot', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.chain('owner', [
    { provider: 'openai', model: 'gpt-6-sol' },
    { provider: 'openai', model: 'gpt-6-astra' },
    { provider: 'openrouter', model: GROK },
    { provider: 'openrouter', model: HAIKU },
  ]);
  const bot = h.runtime.createBot({ name: 'DevBot', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = () => ({ error: 'Bad Gateway' });
  const result = await h.send('owner', chat.id, 'ship it');
  assert.notEqual(result.status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'openai/gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-astra'],
  );
  assert.deepEqual(
    routerCalls(h.calls).map((c) => c.apiKey),
    [KEY_A],
  );
  assert.deepEqual(
    attempts(h, chat.id)
      .filter((a) => a[3] === 'attempt_limit')
      .map((a) => a[1])
      .slice(0, 1),
    [GROK],
  );
});

test('the cap is respected: a paid model over the monthly limit is skipped, and a failed paid attempt releases its reservation', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.chain('owner', [
    { provider: 'openrouter', model: GROK },
    { provider: 'openai', model: 'gpt-6-sol' },
  ]);
  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: 0.01 });
  h.runtime.costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: `openrouter/${GROK}`,
    amountMicros: 10_000,
    pricing: 'metered',
  });
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  h.script.current = (call) => (call.id === 'gpt-6.1-sol' ? { error: OUT_OF_CREDITS } : undefined);
  assert.equal((await h.send('owner', chat.id, 'over the cap')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'gpt-6-sol'],
    'neither OpenRouter GPT-6.1 Sol nor Grok was sent',
  );
  assert.deepEqual(
    attempts(h, chat.id).map((a) => [a[1], a[2], a[3]]),
    [
      ['gpt-6.1-sol', 'failed', 'credits'],
      ['openai/gpt-6.1-sol', 'skipped', 'cap'],
      [GROK, 'skipped', 'cap'],
      ['gpt-6-sol', 'answered', null],
    ],
  );

  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: 50 });
  h.calls.length = 0;
  h.script.current = (call) =>
    call.id !== 'gpt-6-sol' ? { error: '402 Insufficient credits' } : undefined;
  assert.equal((await h.send('owner', chat.id, 'with room')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'openai/gpt-6.1-sol', GROK, 'gpt-6-sol'],
  );
  assert.equal(h.runtime.openrouter.reservations.size, 0);
  assert.equal(h.runtime.openrouter.spend('owner').reservedMicros, 0);
  const failedPaid = h.runtime.store.db
    .prepare('SELECT pricing, amountMicros, meta FROM cost_events WHERE resource=? AND runId=?')
    .get(`openrouter/${GROK}`, h.runtime.store.latestRun(chat.id)!.id) as {
    pricing: string;
    amountMicros: number;
    meta: string;
  };
  assert.deepEqual(
    [failedPaid.pricing, failedPaid.amountMicros],
    ['metered', 0],
    'zero reported cost does not classify a failed paid attempt as free',
  );
  assert.equal(JSON.parse(failedPaid.meta).outcome, 'failed');
});

test('a run uses only its requester’s list and key: B’s run never uses A’s', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.partner.post('/api/v1/providers/openrouter/key', { key: KEY_B });
  const ownerList = await h.chain('owner', [{ provider: 'openai', model: 'gpt-6-sol' }]);
  await h.chain('partner', [{ provider: 'openrouter', model: HAIKU }]);
  assert.deepEqual(
    (await h.owner.get('/api/state')).modelFallback.models.map((m: { model: string }) => m.model),
    ['gpt-6-sol'],
  );
  assert.deepEqual(
    (await h.partner.get('/api/state')).modelFallback.models.map((m: { model: string }) => m.model),
    [HAIKU],
  );
  const bot = h.runtime.createBot({ name: 'Shared', provider: 'openai', model: 'gpt-6.1-sol' });
  h.script.current = (call) => (call.id === 'gpt-6.1-sol' ? { error: OUT_OF_CREDITS } : undefined);
  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(bot.id, B, 'owner', Date.now());
  const theirs = await h.runtime.createChat(bot.id, '', null, B);
  h.script.current = (call) =>
    call.id.endsWith('gpt-6.1-sol') ? { error: OUT_OF_CREDITS } : undefined;
  assert.equal((await h.send(B, theirs.id, 'from B')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.id, c.apiKey]),
    [
      ['gpt-6.1-sol', undefined],
      ['openai/gpt-6.1-sol', KEY_B],
      [HAIKU, KEY_B],
    ],
  );
  const rows = h.runtime.store.db
    .prepare("SELECT DISTINCT account FROM cost_events WHERE source='openrouter'")
    .all();
  assert.deepEqual(
    rows.map((r) => r.account),
    [B],
  );
  h.calls.length = 0;
  const mine = await h.runtime.createChat(bot.id);
  assert.equal((await h.send('owner', mine.id, 'from A')).status, 'done');
  assert.deepEqual(
    h.calls.map((c) => [c.id, c.apiKey]),
    [
      ['gpt-6.1-sol', undefined],
      ['openai/gpt-6.1-sol', KEY_A],
      ['gpt-6-sol', undefined],
    ],
  );
  assert.equal(
    (
      await h.partner.post('/api/v1/model-fallback', {
        models: [],
        expectedRevision: 0,
        account: 'owner',
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await h.partner.post('/api/v1/model-fallback/undo', {
        id: ownerList.auditId,
        expectedRevision: ownerList.revision,
      })
    ).status,
    400,
    'B cannot undo the owner’s change',
  );
});

test('Stop during a retry stops everything: no further model is tried', async (t) => {
  const h = await household(t);
  await h.chain('owner', [
    { provider: 'openai', model: 'gpt-6-sol' },
    { provider: 'openai', model: 'gpt-6-astra' },
  ]);
  const bot = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(bot.id);
  let hanging;
  const reached = new Promise((resolve) => {
    hanging = resolve;
  });
  h.script.current = (call) =>
    call.id === 'gpt-6.1-sol' ? { error: OUT_OF_CREDITS } : { hang: true };
  h.script.hanging = hanging;
  const submission = await h.runtime.submit(chat.id, 'stop me', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await reached;
  await h.runtime.stop(chat.id);
  await submission.wait(ctx).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol', 'gpt-6-sol'],
    'Astra was never tried after Stop',
  );
  assert.equal(h.runtime.store.latestRun(chat.id)!.status, 'cancelled');
});

test('message_bot with a model: an invalid one creates nothing; a paid one runs that task only on the person’s key and leaves the recipient’s default', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const lead = h.runtime.createBot({ name: 'Grok Bot', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) =>
    call.input.includes('bogus model') && call.step === 0
      ? {
          tool: [
            'message_bot',
            { bot: 'PA', message: 'Task one', model: { provider: 'openrouter', id: 'nope/never' } },
          ],
        }
      : undefined;
  await h.send('owner', chat.id, 'bogus model');
  const refusal = (await h.runtime.monitor(chat.id)).entries
    .flatMap((e) => e.model || [])
    .findLast((m) => m.role === 'toolResult') as Said;
  assert.equal(refusal.isError, true);
  assert.equal(
    h.runtime.store.chats().filter((c) => c.parentId === chat.id).length,
    0,
    'nothing was created',
  );

  h.calls.length = 0;
  h.script.current = (call) =>
    call.input.includes('use grok') && call.step === 0
      ? {
          tool: [
            'message_bot',
            { bot: 'PA', message: 'Task two', model: { provider: 'openrouter', id: GROK } },
          ],
        }
      : undefined;
  assert.equal((await h.send('owner', chat.id, 'use grok for PA')).status, 'done');
  const child = h.runtime.store.chats().find((c) => c.parentId === chat.id)!;
  assert.deepEqual(
    routerCalls(h.calls).map((c) => [c.id, c.apiKey]),
    [[GROK, KEY_A]],
  );
  assert.equal(h.runtime.store.bot(pa.id).model, 'gpt-6.1-sol');
  assert.equal(h.runtime.preferences.chatModel(child.id).override, null);
  h.calls.length = 0;
  await h.send('owner', child.id, 'follow-up in the delegated chat');
  assert.deepEqual(
    h.calls.map((c) => c.id),
    ['gpt-6.1-sol'],
  );
});

test('set_model picks a paid model only on a person’s own turn in that chat, and only from the requester’s list', async (t) => {
  const h = await household(t);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.get('/api/state');
  const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
  const pa = h.runtime.createBot({ name: 'PA', provider: 'openai', model: 'gpt-6.1-sol' });
  const chat = await h.runtime.createChat(lead.id);
  h.script.current = (call) => {
    if (call.input.includes('delegate it') && call.step === 0)
      return { tool: ['message_bot', { bot: 'PA', message: 'switch yourself' }] };
    if (call.input.includes('switch yourself') && call.step === 0)
      return { tool: ['set_model', { provider: 'openrouter', id: GROK }] };
    return undefined;
  };
  await h.send('owner', chat.id, 'delegate it');
  const child = h.runtime.store.chats().find((c) => c.parentId === chat.id)!;
  const refusal = (await h.runtime.monitor(child.id)).entries
    .flatMap((e) => e.model || [])
    .find((m) => m.role === 'toolResult') as Said;
  assert.match(
    refusal.content[0].text,
    /Grok 4\.7 is pay per use\. A bot can choose a pay-per-use model only when a person asks for it in their own message/,
  );
  assert.equal(h.runtime.preferences.chatModel(child.id).override, null);
  h.script.current = (call) =>
    call.input.includes('sub switch') && call.step === 0
      ? { tool: ['message_bot', { bot: 'PA', message: 'switch to astra' }] }
      : call.input.includes('switch to astra') && call.step === 0
        ? { tool: ['set_model', { provider: 'openai', id: 'gpt-6-astra' }] }
        : undefined;
  await h.send('owner', chat.id, 'sub switch');
  const second = h.runtime.store.chats().find((c) => c.parentId === chat.id)!;
  assert.equal(second.id, child.id);
  assert.deepEqual(
    { ...h.runtime.preferences.chatModel(second.id).override },
    { provider: 'openai', model: 'gpt-6-astra' },
  );

  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(pa.id, B, 'owner', Date.now());

  const theirs = await h.runtime.createChat(pa.id, '', null, B);
  h.script.current = (call) =>
    call.input.includes('B wants grok') && call.step === 0
      ? { tool: ['set_model', { provider: 'openrouter', id: GROK }] }
      : undefined;
  await h.send(B, theirs.id, 'B wants grok');
  const isolation = (await h.runtime.monitor(theirs.id)).entries
    .flatMap((e) => e.model || [])
    .findLast((m) => m.role === 'toolResult') as Said;
  assert.match(
    isolation.content[0].text,
    /isn’t a model this request can use\. Valid models: openai\/gpt-6\.1-sol/,
  );
  assert.doesNotMatch(isolation.content[0].text.split('Valid models:')[1]!, /openrouter\//);
  assert.equal(h.runtime.preferences.chatModel(theirs.id).override, null);
});

test('empty stopReason length responses fail as context overflow and fall back instead of silently completing', async () => {
  const runCase = async ({
    chain,
    primaryContent,
    primaryStop,
  }: {
    chain: Array<{ provider: string; model: string }>;
    primaryContent: AssistantMessage['content'];
    primaryStop: AssistantMessage['stopReason'];
  }) => {
    const attempts: Array<{
      provider: string;
      model: string;
      outcome: string;
      failure?: string | null;
      at: number;
    }> = [];
    const routed = createMeteredRouting({
      fallback: {
        ledger: {
          attempts: () => attempts.map((a) => ({ ...a, failure: a.failure ?? null })),
          record: (_runId, attempt) => {
            attempts.push({ ...attempt, at: Date.now() });
            return attempts.length;
          },
        },
        chain: () => chain,
        resolve: (_account, ref) => ({
          model: fake<PiModel>({
            provider: ref.provider,
            id: ref.model,
            api: 'openai-completions',
          }),
        }),
        name: (_account, ref) => `${ref.provider}/${ref.model}`,
        changed: () => {},
      },
      start: (_who, model) => {
        const stream = createAssistantMessageEventStream();
        const isPrimary = model.id === 'small-context-model';
        const message: AssistantMessage = isPrimary
          ? {
              role: 'assistant',
              content: primaryContent,
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: {
                input: 214907,
                output: 1,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 214908,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: primaryStop,
              timestamp: Date.now(),
            }
          : {
              role: 'assistant',
              content: [{ type: 'text', text: 'Recovered on backup model.' }],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: {
                input: 1000,
                output: 10,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 1010,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: 'stop',
              timestamp: Date.now(),
            };
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: message });
          stream.push({
            type: 'done',
            reason: message.stopReason === 'length' ? 'length' : 'stop',
            message,
          });
          stream.end(message);
        });
        return { stream, model };
      },
      started: () => {},
      record: () => {},
    });
    const stream = routed(
      { account: 'owner', chatId: '1', runId: 'run-empty-len' },
      fake<PiModel>({
        provider: 'custom-local',
        id: 'small-context-model',
        api: 'openai-completions',
      }),
      { messages: [] },
      {},
      'chat',
    );
    for await (const _ of stream) {
    }
    return { final: await stream.result(), attempts };
  };

  const withFallback = await runCase({
    chain: [{ provider: 'openai', model: 'gpt-6-backup' }],
    primaryContent: [],
    primaryStop: 'length',
  });
  assert.equal(withFallback.final.stopReason, 'stop');
  assert.equal(withFallback.final.model, 'gpt-6-backup');
  assert.ok(
    withFallback.attempts.some(
      (a) => a.model === 'small-context-model' && a.outcome === 'failed' && a.failure === 'context',
    ),
  );

  const thinkingOnly = await runCase({
    chain: [{ provider: 'openai', model: 'gpt-6-backup' }],
    primaryContent: [{ type: 'thinking', thinking: 'internal thoughts only' }],
    primaryStop: 'length',
  });
  assert.equal(thinkingOnly.final.stopReason, 'stop');
  assert.equal(thinkingOnly.final.model, 'gpt-6-backup');

  const withoutFallback = await runCase({
    chain: [],
    primaryContent: [],
    primaryStop: 'length',
  });
  assert.equal(withoutFallback.final.stopReason, 'error');
  assert.match(withoutFallback.final.errorMessage ?? '', /too long|context/i);

  const nonEmptyLength = await runCase({
    chain: [{ provider: 'openai', model: 'gpt-6-backup' }],
    primaryContent: [{ type: 'text', text: 'Real partial text.' }],
    primaryStop: 'length',
  });
  assert.equal(nonEmptyLength.final.stopReason, 'length');
  assert.equal(nonEmptyLength.final.model, 'small-context-model');
});
