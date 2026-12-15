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
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type { ProviderReady } from '../../server/computers/provider.ts';

type Step = { type: string; op?: string; url?: string };
type StandInProvider = Omit<ComputerProvider, 'validate' | 'act'> & {
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  act(id: string | null, action: Step): Promise<object>;
};

test('a run that ends while a click waits on the page state is refused in words, and nothing is clicked', async (t) => {
  const calls: [string, JsonObject][] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const next =
      calls[context.messages.slice(last + 1).filter((x) => x.role === 'toolResult').length];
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
  const dispatched: Step[] = [];
  let endRun = () => {};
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
      if (action.op === 'locate') {
        endRun();
        return {
          ok: true,
          op: 'locate',
          url: 'https://acme.example/pay',
          title: 'Pay',
          control: 'button',
          fields: [],
        };
      }
      dispatched.push(action);
      return { ok: true, op: action.op, url: 'https://acme.example/pay', title: 'Pay' };
    },
  }) as ComputerProvider;
  const dir = await mkdtemp(join(tmpdir(), 'botroom-ended-run-'));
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
  const chat = await runtime.createChat(bot.id);
  endRun = () => {
    runtime.store.db
      .prepare("UPDATE runs SET status='completed' WHERE chatId=? AND status='running'")
      .run(chat.id);
  };
  const { jobId } = (await runtime.cloud.acquire({ chatId: chat.id, requestId: 'bot-pay' })) as {
    jobId: string;
  };
  assert.ok(jobId);
  calls.push(['cloud_action', { jobId, action: { type: 'browse', op: 'click', target: 'Pay' } }]);
  await (
    await runtime.submit(chat.id, 'pay the invoice', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  )
    .wait(ctx)
    .catch(() => {});

  assert.deepEqual(
    dispatched.filter((action) => action.op === 'click'),
    [],
    'nothing was clicked',
  );
  const [answer] = (await runtime.transcript(chat.id)).entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === 'toolResult')
    .map((message) => JSON.stringify(message.content));
  assert.ok(answer, 'the click has an answer');
  assert.doesNotMatch(answer, /Cannot read properties/);
  assert.match(answer, /This run has ended/);
});
