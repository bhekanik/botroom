import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const REPLY_AT = Date.now();

function modelsWithAcknowledgement() {
  const models = createModels();
  models.setProvider(openaiProvider());
  let turn = 0;
  models.streamSimple = (model) => {
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content:
        ++turn === 1
          ? [
              { type: 'text', text: '👍' },
              {
                type: 'toolCall',
                id: 'work',
                name: 'weather',
                arguments: { place: 'London', days: 1 },
              },
            ]
          : [{ type: 'text', text: '✅' }],
      stopReason: turn === 1 ? 'toolUse' : 'stop',
      timestamp: REPLY_AT + turn,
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
let shared: ReturnType<typeof build> | null = null;
function build() {
  return (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-u4-runtime-'));
    let entered!: (value?: unknown) => void, release!: (value?: unknown) => void;
    const started = new Promise((resolve) => {
      entered = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const runtime = await createRuntime(dir, {
      models: modelsWithAcknowledgement(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
      everyday: {
        fetch: (async () => {
          entered();
          await gate;
          return new Response(JSON.stringify({ results: [] }), {
            headers: { 'content-type': 'application/json' },
          });
        }) as unknown as typeof fetch,
      },
    });
    return {
      runtime,
      started,
      release,
      close: async () => {
        release();
        await runtime.close();
        await rm(dir, { recursive: true, force: true });
      },
    };
  })();
}
after(async () => {
  if (shared) await (await shared).close();
});
const workspace = async () => (shared ??= build());

test(
  'real Pi committed identities distinguish an emoji acknowledgement from later final completion and survive reindex',
  { timeout: 6000 },
  async (t) => {
    const { runtime, started, release } = await workspace();
    const a = runtime.createBot({ name: 'A' }),
      b = runtime.createBot({ name: 'B' });
    const chat = await runtime.createChat(a.id);
    await runtime.createChat(b.id);
    const submission = await runtime.submit(chat.id, 'Do fixture work', 'one');
    await started;
    const running = await runtime.snapshot(chat.id);
    assert.equal(running.chats.find((c) => c.id === chat.id)!.busy, true);
    const interim = await runtime.attention.snapshot('reader', chat.id);
    assert.equal(interim.unread.length, 0, 'a message whose tool still runs waits for its card');
    release();
    await submission.wait(BACKGROUND_CONTEXT);
    const changes = () =>
      (runtime.store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
    const unread = changes();
    runtime.live.refresh('reader');
    assert.equal(changes(), unread, 'a read right after a reply writes nothing (D-058)');
    const indexed = () => runtime.attention.unread('reader').length === 2;
    for (let tries = 0; !indexed() && tries < 60; tries++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const writes = () =>
      (runtime.store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
    const before = writes();
    const final = await runtime.attention.snapshot('reader', chat.id);
    assert.equal(writes(), before, 'a read writes nothing (D-058)');
    assert.equal(final.unread.length, 2);
    assert.equal(final.unread[0]!.timestamp, REPLY_AT + 1);
    const key = JSON.parse(final.unread[0]!.messageKey);
    assert.equal(typeof key[0], 'number');
    assert.equal(key[1], 0);
    assert.equal((await runtime.attention.snapshot('reader', chat.id)).unread.length, 2);
    assert.equal(
      (await runtime.snapshot(chat.id)).chats.find((c) => c.id === chat.id)!.busy,
      false,
    );
    assert.equal(runtime.store.latestRun(chat.id)!.status, 'completed');
  },
);
test(
  'all-chat active questions/settings/policy/schedules survive historical limits and Stop removes current input attention',
  { timeout: 6000 },
  async (t) => {
    const { runtime } = await workspace();
    const bot = runtime.createBot({ name: 'Pending' });
    const a = await runtime.createChat(bot.id),
      b = await runtime.createChat(bot.id);
    const run = runtime.store.beginRun(a.id, 'fixture-request');
    const question = runtime.interactions.request(
      { questions: [{ question: 'Which?', options: ['One'] }] },
      a.id,
      'question',
      run,
    );
    const setting = runtime.settingCards.request({ chatId: a.id, requestId: 'timezone' });
    const policy = runtime.policy.request({
      chatId: a.id,
      requestKey: 'review',
      payload: { kind: 'preference' },
      deadline: Date.now() + 60000,
    });
    const proposal = runtime.automation.propose({
      chatId: a.id,
      prompt: 'Fixture schedule',
      spec: { type: 'interval', minutes: 10 },
    });
    const db = runtime.store.db;
    for (let i = 0; i < 110; i++) {
      db.prepare(
        "INSERT INTO intent_questions SELECT ?,chatId,?,fingerprint,runId,rootRunId,deadline,principals,responsibilityRevision,payload,answers,step,revision,'cancelled',created+? FROM intent_questions WHERE id=?",
      ).run(`history-${i}`, `history-key-${i}`, i, question.id);
    }
    const state = await runtime.attention.snapshot('reader', b.id);
    for (const target of [
      `intent-${question.id}`,
      `setting-${setting.id}`,
      `policy-${policy.id}`,
      `schedule-${proposal.id}`,
    ])
      assert.ok(
        state.items.some((item) => item.chatId === a.id && item.target === target),
        target,
      );
    assert.equal(runtime.interactions.list(a.id)[0]!.id, question.id);
    await runtime.stop(a.id);
    const stopped = await runtime.attention.snapshot('reader', b.id);
    assert.equal(
      stopped.items.some(
        (item) =>
          item.target === `intent-${question.id}` ||
          item.target === `setting-${setting.id}` ||
          item.target === `policy-${policy.id}`,
      ),
      false,
    );
  },
);
test('a paused setup whose bot is gone neither stops a restart nor asks for attention', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-orphan-setup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = {
    models: modelsWithAcknowledgement(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  };
  const first = await createRuntime(dir, options);
  first.store.db
    .prepare(
      "INSERT INTO bot_onboarding VALUES ('ghost','ghost-chat','ghost-chat','paused',0,0,0,'','{}','[]')",
    )
    .run();
  await first.close();
  const restarted = await createRuntime(dir, options);
  t.after(() => restarted.close());
  assert.equal(
    restarted.attention.pending().some((item) => item.target === 'setup-ghost'),
    false,
  );
});
