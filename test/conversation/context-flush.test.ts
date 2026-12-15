import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { BUDGET, contextBudget } from '../../server/conversation/prompt/context-budget.ts';
import { idleTrigger } from '../../server/conversation/compaction/context-flush.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';

import type { Runtime } from '../../server/runtime/compose.ts';

const textOf = (message: Message) =>
  typeof message.content === 'string'
    ? message.content
    : (message.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

function scripted(world: { input: number }) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const isSummary = context.messages.some(
      (message) =>
        message.role === 'system' && textOf(message).includes('context summarization assistant'),
    );
    const text = isSummary
      ? '## Goal\nWork.\n## Key Decisions\nNone.\n## Next Steps\nNone.'
      : 'Done.';
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: world.input,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: world.input + 1,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

const world = { input: 1 };
const flushed: unknown[] = [];
let lab: Promise<{ dir: string; runtime: Runtime }> | undefined;
const open = () =>
  (lab ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'context-flush-'));
    const runtime = await createRuntime(dir, {
      models: scripted(world),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async ({ input }) => {
        flushed.push(input);
        return JSON.stringify({
          notes: [],
          constraints: [{ text: 'Never email Dana before 9am.', kind: 'do_not', sources: [0] }],
          reason: 'Kept a stated rule.',
        });
      },
      compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
    });
    return { dir, runtime };
  })());
after(async () => {
  if (!lab) return;
  const { dir, runtime } = await lab;
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

const settleIn = async (read: () => unknown, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await read()) return;
  throw new Error('never settled');
};

async function desk() {
  const { runtime } = await open();
  const bot = runtime.createBot(
    { name: `PA ${randomUUID().slice(0, 6)}`, instructions: 'Personal assistant.' },
    'owner',
  );
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  const say = async (text: string) =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
  const proposals = () => runtime.constraints.pending(chat.id, 'owner');
  return { runtime, bot, chat, say, proposals };
}
const NEAR_WARN = Math.floor(
  (contextBudget(1_047_576, { reserveTokens: 500, backgroundTokens: 0 })!.warnAt +
    contextBudget(1_047_576, { reserveTokens: 500, backgroundTokens: 0 })!.compactAt) /
    2,
);

test(
  'near warnAt the flush writes a proposal once and shows nothing; a second approach does not flush',
  { timeout: 60_000 },
  async () => {
    const { runtime, chat, say, proposals } = await desk();
    const rowsOf = () =>
      runtime.store.db
        .prepare('SELECT kind FROM journal_entries WHERE chatId=?')
        .all(chat.id)
        .map((row) => row.kind);
    world.input = 1;
    await say('Never email Dana before 9am.');
    await sleep(100);
    assert.equal(flushed.length, 0, 'a conversation below warnAt is not flushed');

    runtime.live.reconcile();
    const before = { journal: rowsOf().length, unread: runtime.attention.unread('owner').length };
    world.input = NEAR_WARN;
    await say('Thanks.');
    await settleIn(() => proposals().length === 1);
    assert.equal(flushed.length, 1);
    assert.equal(
      proposals()[0]!.text,
      'Never email Dana before 9am.',
      'the flush wrote a proposal',
    );
    assert.equal(
      rowsOf().length,
      before.journal + 2,
      "the journal holds only the person's message and the bot's reply: the flush added nothing",
    );
    runtime.live.reconcile();
    assert.equal(
      runtime.attention.unread('owner').length,
      before.unread + 1,
      'only the reply to the thanks is unread: the flush is not',
    );
    const pass = () =>
      runtime.store.db
        .prepare("SELECT status FROM dream_jobs WHERE json_extract(authority,'$.kind')='flush'")
        .all();
    await settleIn(() => pass()[0]?.status === 'completed');
    assert.equal(pass().length, 1);

    await say('One more thing.');
    await sleep(200);
    assert.equal(
      flushed.length,
      1,
      'a second approach to warnAt in the same generation does not flush again',
    );
  },
);

test(
  'the idle trigger names the cut in the fixed order, and the sweep cuts an idle conversation above warnAt once',
  { timeout: 60_000 },
  async () => {
    const budget = contextBudget(1_047_576)!;
    const idle = BUDGET.warmCacheIdleMs;
    assert.equal(idleTrigger({ budget, lastInput: budget.warnAt, idleMs: idle }), 'warm_cache');
    assert.equal(
      idleTrigger({ budget, lastInput: budget.compactAt, idleMs: idle }),
      'budget',
      'over the budget wins over a warm cache',
    );
    assert.equal(
      idleTrigger({ budget, lastInput: budget.warnAt, idleMs: idle - 1 }),
      null,
      'not idle long enough',
    );
    assert.equal(
      idleTrigger({ budget, lastInput: budget.warnAt - 1, idleMs: idle }),
      null,
      'below warnAt',
    );
    assert.equal(
      idleTrigger({ budget: null, lastInput: 1, idleMs: idle }),
      null,
      'no known window',
    );

    const { runtime, chat, say } = await desk();
    const before = flushed.length;
    world.input = NEAR_WARN;
    await say('We are planning the offsite.');
    await settleIn(() => flushed.length > before);
    const now = Date.now();
    await runtime.contextFlush.sweep(now + 2 * 60_000);
    assert.equal(
      runtime.compactions.recent(chat.id).length,
      0,
      'a conversation idle for two minutes is left alone',
    );
    await runtime.contextFlush.sweep(now + idle + 60_000);
    const [record] = runtime.compactions.recent(chat.id);
    assert.equal(record!.status, 'recorded');
    assert.equal(record!.audit.trigger, 'warm_cache');
    assert.equal((await runtime.snapshot(chat.id, 'owner')).context!.state, 'condensed');
    await runtime.contextFlush.sweep(now + 2 * idle);
    assert.equal(
      runtime.compactions.recent(chat.id).length,
      1,
      'a conversation that was just condensed is not cut again',
    );
  },
);
