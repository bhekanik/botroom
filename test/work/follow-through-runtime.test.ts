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
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

type Said = { content?: string | { type: string; text?: string }[] | null };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail(`Timed out waiting for ${label}`);
}
const TOTAL = 'The checked total is 42.';
const textOf = (message: Said) =>
  typeof message.content === 'string'
    ? message.content
    : (message.content ?? []).map((part) => part.text ?? '').join('');

function model() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (chosen, context) => {
    const last = context.messages.at(-1)!;
    const recorded = context.messages.some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    const side = last.role === 'user' && textOf(last).includes('side question');
    const tool = last.role === 'user' && !recorded && !side;
    const text = side
      ? 'The side answer.'
      : last.role === 'toolResult'
        ? 'I still need to check the total.'
        : TOTAL;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: chosen.api,
      provider: chosen.provider,
      model: chosen.id,
      timestamp: Date.now(),
      content: tool
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'run_outcome',
              arguments: {
                outcome: 'continue',
                reason: 'The total is not ready.',
                nextAction: 'Return the checked total.',
              },
            },
          ]
        : [{ type: 'text', text }],
      stopReason: tool ? 'toolUse' : 'stop',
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
  return models;
}

const open = (dir: string, options: RuntimeOptions = {}) =>
  createRuntime(dir, {
    models: model(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    ...options,
  });
const ask = (runtime: Runtime, chat: { id: string }, text: string) =>
  runtime.submit(chat.id, text, randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
const replies = async (runtime: Runtime, chat: { id: string }) =>
  (await runtime.transcript(chat.id)).entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === 'assistant')
    .map(textOf)
    .filter(Boolean);

async function interrupted(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-follow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let closed: ReturnType<Runtime['close']> | null = null,
    first: Runtime;
  first = await open(dir, {
    beforeAdmission: async ({ source }) => {
      if (source === 'internal') {
        closed ??= first.close();
        throw new Error('The coordinator is closing.');
      }
    },
  });
  const bot = first.createBot({ name: 'Finisher' }),
    chat = await first.desks.ensure(bot.id, 'owner');
  await (await ask(first, chat, 'Tell me the checked total.')).wait(ctx);
  await until(() => closed !== null, 'the interrupted admission');
  await closed;
  const runtime = await open(dir);
  t.after(() => runtime.close());
  return { runtime, chat };
}

test(
  'work recorded after the coordinator has sat idle still continues',
  { timeout: 20_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-follow-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const runtime = await open(dir);
    t.after(() => runtime.close());
    const bot = runtime.createBot({ name: 'Finisher' }),
      chat = await runtime.desks.ensure(bot.id, 'owner');
    await wait(1500);
    await (await ask(runtime, chat, 'Tell me the checked total.')).wait(ctx);
    await until(async () => (await replies(runtime, chat)).includes(TOTAL), 'the result');
  },
);

test(
  'a restart between two slices still delivers the result of the original request',
  { timeout: 20_000 },
  async (t) => {
    const { runtime, chat } = await interrupted(t);
    await until(
      async () => (await replies(runtime, chat)).includes(TOTAL),
      'the result after the restart',
    );
    await wait(1500);
    assert.equal(
      (await replies(runtime, chat)).filter((text) => text === TOTAL).length,
      1,
      'the work continues once',
    );
    assert.equal(
      new Set(
        runtime.store.db
          .prepare("SELECT rootRunId FROM runs WHERE chatId=? AND requestId LIKE 'slice-%'")
          .all(chat.id)
          .map((row) => row.rootRunId),
      ).size,
      1,
    );
  },
);
