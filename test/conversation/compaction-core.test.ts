import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, Message, SystemMessage } from '@earendil-works/pi-ai';

import type { Runtime } from '../../server/runtime/compose.ts';

type World = {
  requests: Message[][];
  summary: (messages: Message[]) => string;
  gate: ((text: string) => Promise<void>) | null;
};

const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
const textOf = (message: { content?: string | { type: string; text?: string }[] | null }) =>
  typeof message.content === 'string'
    ? message.content
    : (message.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

function scripted(world: World) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const isSummary = context.messages.some(
      (message) =>
        message.role === 'system' && textOf(message).includes('context summarization assistant'),
    );
    if (!isSummary) world.requests.push(context.messages);
    const text = isSummary ? world.summary(context.messages) : 'Done.';
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text }],
      stopReason: 'stop',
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
    void (async () => {
      if (isSummary) await world.gate?.(text);
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    })();
    return stream;
  };
  return m;
}

const world: World = { requests: [], summary: () => '', gate: null };
let lab: Promise<{ dir: string; runtime: Runtime }> | undefined;
const open = () =>
  (lab ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'compaction-core-'));
    const runtime = await createRuntime(dir, {
      models: scripted(world),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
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

async function desk() {
  const { runtime } = await open();
  const bot = runtime.createBot(
    { name: `PA ${randomUUID().slice(0, 6)}`, instructions: 'Personal assistant.' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Desk');
  const say = async (text: string) =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
  const view = async () => (await runtime.monitor(chat.id)).entries;
  const summaries = async () =>
    (await view())
      .filter((entry) => entry.kind === 'pi.compaction')
      .map((entry) => textOf(entry.model![0]!));
  const rows = () =>
    runtime.store.db
      .prepare('SELECT status, reason FROM compactions WHERE chatId=? ORDER BY created, rowid')
      .all(chat.id);
  return { runtime, bot, chat, say, view, summaries, rows };
}
const lead = (request: Message[]) => request[0] as SystemMessage;
const settleIn = async (read: () => unknown, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await read()) return;
  throw new Error('never settled');
};

test(
  "the hook supplies Botroom's checkpoint and summary, and the cached prefix is untouched",
  { timeout: 60_000 },
  async () => {
    const { runtime, chat, say, summaries } = await desk();
    const bot = runtime.store.chat(chat.id).botId;
    const seeded = runtime.store.beginRun(chat.id, 'seed', null)!;
    const item = runtime.workItems.open(
      chat.id,
      'owner',
      { title: 'Check the budget', doneWhen: 'The budget is checked' },
      { chatId: chat.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
    ).item;
    runtime.store.finishRun(seeded.id, 'completed');
    world.summary = () =>
      `## Goal\nPlan the venue.\n## Progress\nDone.\n## Key Decisions\nOld Hall (INV-2041).\n## Next Steps\nFinish ${item.id}.\n## Critical Context\nINV-2041 on 2026-03-02.`;
    await say('We decided the venue is the Old Hall, invoice INV-2041, due 2026-03-02.');
    await say('Thanks.');
    const before = lead(world.requests.at(-1)!);

    const record = await runtime.compactNow(chat.id);
    assert.equal(record!.status, 'recorded');
    assert.equal(record!.reason, 'manual');
    assert.equal(record!.audit.quality, 'ok', record!.audit.reason as string);
    assert.equal(record!.audit.trigger, 'manual');
    assert.deepEqual(record!.audit.checkpoint, {
      decisions: 0,
      constraints: 0,
      openWork: 1,
      identifiers: 2,
    });
    assert.match(record!.summary!, /Checkpoint \(taken from Botroom's records/);
    assert.match(
      record!.summary!,
      new RegExp(`\\[${item.id} r1\\] Check the budget`),
      'the open item is in the checkpoint with its revision',
    );
    assert.match(
      record!.summary!,
      /INV-2041, 2026-03-02/,
      'the exact identifiers are in the checkpoint',
    );
    assert.equal((await summaries()).length, 1);

    await say('And again.');
    const after = lead(world.requests.at(-1)!);
    assert.deepEqual(
      [hash(after.content), hash(after.sections), hash(after.toolsAdded)],
      [hash(before.content), hash(before.sections), hash(before.toolsAdded)],
      'the system message, sections and tools hash the same before and after the cut',
    );
    assert.ok(
      world.requests
        .at(-1)!
        .some(
          (message) => message.role === 'user' && textOf(message).includes('INV-2041, 2026-03-02'),
        ),
      "the next request carries Botroom's summary",
    );
    assert.equal(bot, runtime.store.chat(chat.id).botId);
  },
);

test(
  'two cuts of one range commit one summary, a declined cut leaves no row, a slower older cut is superseded, and the person is answered meanwhile',
  { timeout: 90_000 },
  async () => {
    const { runtime, chat, say, summaries, rows } = await desk();
    world.summary = () => 'unused';
    await say('one');
    await say('two');
    let release!: (value?: unknown) => void;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let gated = 0;
    world.summary = () => '## Goal\n## Key Decisions\n## Next Steps\nFAST';
    world.gate = async () => {
      if (++gated === 1) await held;
    };
    const slow = runtime.compactNow(chat.id);
    await settleIn(() => rows().some((row) => row.status === 'committing'));

    await runtime.compactNow(chat.id);
    assert.deepEqual(
      rows().map((row) => row.status),
      ['committing'],
    );
    assert.equal(gated, 1, 'the second cut never asked for a summary');

    await say('sent while the summary is written');
    const request = world.requests.at(-1)!;
    assert.match(
      textOf(request.findLast((message) => message.role === 'user')!),
      /sent while the summary is written/,
    );
    assert.equal(
      (await runtime.monitor(chat.id)).entries.at(-1)!.kind,
      'pi.assistant',
      'the model answered it',
    );

    world.gate = null;
    const fast = await runtime.compactNow(chat.id);
    assert.equal(fast!.status, 'recorded');
    release();
    await slow;
    await settleIn(() => rows().every((row) => row.status !== 'committing'));
    assert.deepEqual(
      rows().map((row) => row.status),
      ['superseded', 'recorded'],
    );
    const landed = await summaries();
    assert.equal(landed.length, 1);
    assert.match(landed[0]!, /FAST/);
    assert.match(fast!.summary!, /FAST/);
  },
);
