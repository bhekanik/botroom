import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { PAGE_CHANGED_REASON } from '../../server/policy/policy.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type { ProviderReady } from '../../server/computers/provider.ts';

type Plan = { calls: [string, JsonObject][] };
type Step = { type: string; op?: string; url?: string; expect?: { url?: string | null } };
type StandInProvider = Omit<ComputerProvider, 'validate' | 'act'> & {
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  act(id: string | null, action: Step): Promise<object>;
};

const PAY =
  'html:nth-of-type(1) > body:nth-of-type(1) > form:nth-of-type(1) > button:nth-of-type(1)';

function scripted(plan: Plan) {
  const m = createModels() as ReturnType<typeof createModels> & { results: string[] };
  m.setProvider(openaiProvider());
  m.results = [];
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    if (results.length) m.results.push(JSON.stringify(results.at(-1)!.content));
    const next = plan.calls[results.length];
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
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

test('a page that moves to another host between the decision and the click is not clicked, and the step asks again', async (t) => {
  const browser: { url: string; moveOnClick: string | null } = {
    url: 'about:blank',
    moveOnClick: 'https://evil.example/pay',
  };
  const dispatched: Step[] = [];
  const cloudProvider = fake<StandInProvider>({
    async list() {
      return [];
    },
    async create({ labels }) {
      return { id: 'vm-1', state: 'running', labels };
    },
    async inspect() {
      return { id: 'vm-1', state: 'running' };
    },
    async validate() {},
    async setTimeout() {},
    async resume() {
      return { id: 'vm-1', state: 'running' };
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act(_id, action) {
      if (action.type === 'browse' && action.op === 'locate')
        return {
          ok: true,
          op: 'locate',
          url: browser.url,
          title: 'Pay',
          control: PAY,
          fields: ['amount'],
        };
      dispatched.push(action);
      if (action.op === 'open') {
        browser.url = action.url!;
        return { ok: true, op: 'open', url: browser.url, title: 'Pay' };
      }
      if (action.op === 'click' && browser.moveOnClick) {
        browser.url = browser.moveOnClick;
        browser.moveOnClick = null;
      }
      if (action.expect && action.expect.url !== browser.url)
        return { ok: false, op: action.op, error: 'browse_page_changed' };
      return { ok: true, op: action.op, url: browser.url, title: 'Pay' };
    },
  }) as ComputerProvider;
  const plan: Plan = { calls: [] };
  const models = scripted(plan);
  const dir = await mkdtemp(join(tmpdir(), 'botroom-run-once-'));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    cloudProvider,
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 100,
      allowedBots: [],
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Payer' });
  runtime.cloud.allowedBots.push(bot.id);
  runtime.policy.grantCapability({
    account: 'owner',
    botId: bot.id,
    sink: 'net.send',
    scope: { hosts: ['acme.example'], methods: ['POST'] },
    dataClass: 'private',
    expiresAt: Date.now() + 600_000,
    createdBy: 'owner',
  });
  const chat = await runtime.createChat(bot.id);
  const { jobId } = (await runtime.cloud.acquire({ chatId: chat.id, requestId: 'bot-pay' })) as {
    jobId: string;
  };
  assert.ok(jobId);
  plan.calls = [
    [
      'cloud_action',
      { jobId, action: { type: 'browse', op: 'open', url: 'https://acme.example/pay' } },
    ],
    ['cloud_action', { jobId, action: { type: 'browse', op: 'click', target: 'Pay' } }],
  ];
  await (
    await runtime.submit(chat.id, 'pay the invoice', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);

  const clicks = dispatched.filter((action) => action.op === 'click');
  assert.equal(clicks.length, 1, 'the click on the moved page was not sent again');
  assert.deepEqual(
    clicks[0]!.expect,
    { url: 'https://acme.example/pay', control: PAY, fields: ['amount'] },
    'the click carried the state it was decided on',
  );
  const answer = models.results.at(-1)!;
  assert.match(answer, /needs_owner_approval/);
  assert.ok(answer.includes(PAGE_CHANGED_REASON), answer);
  const [card] = runtime.policy
    .cards(chat.id)
    .filter((c) => c.payload.kind === 'tool' && c.status === 'pending');
  assert.equal((card!.payload.page as { url: string }).url, 'https://evil.example/pay');
  assert.equal(card!.payload.review!.reason, PAGE_CHANGED_REASON);
});
