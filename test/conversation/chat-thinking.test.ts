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
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Conversation, ConversationId } from '@earendil-works/pi-durable';

function answering() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Hello.' }],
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
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

test('a chat created on low reasoning moves to medium with its next message, and a chosen level is kept', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-chat-thinking-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const models = answering();
  const start = () =>
    createRuntime(directory, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      keySecret: 'test-secret-that-is-long-enough-1234',
    });
  const stored = async <Result>(
    ids: string[],
    read: (conversation: Conversation) => Promise<Result>,
  ) => {
    const harness = await Harness.open(
      await openNodeSqliteStorage(join(directory, 'pi.sqlite')),
      { models, registry: createRegistry() },
      ctx,
    );
    try {
      const out: Result[] = [];
      for (const id of ids)
        out.push(
          await read((await harness.conversation(id as unknown as ConversationId, ctx)) as never),
        );
      return out;
    } finally {
      await harness.close(ctx);
    }
  };
  const levels = (ids: string[]) =>
    stored(ids, async (conversation) => (await conversation.agent(ctx)).thinkingLevel);

  let runtime = await start();
  const bot = runtime.createBot({ name: 'PA' });
  const main = await runtime.desks.ensure(bot.id, 'owner');
  const side = await runtime.createChat(bot.id, 'Side chat');
  const ids = [main.id, side.id];
  await runtime.close();
  assert.deepEqual(await levels(ids), ['medium', 'medium'], 'new chats start on medium');
  await stored(ids, (conversation) => conversation.configure({ thinkingLevel: 'low' }, ctx));
  assert.deepEqual(await levels(ids), ['low', 'low']);

  runtime = await start();
  try {
    runtime.preferences.change(
      {
        botId: bot.id,
        chatId: side.id,
        setting: 'chat_thinking',
        value: 'high',
        expectedRevision: 0,
      },
      'human',
      { account: 'owner' },
    );
    for (const id of ids)
      await (
        await runtime.submit(id, 'hello', randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);
  } finally {
    await runtime.close();
  }
  assert.deepEqual(await levels(ids), ['medium', 'high']);
});

test('a thinking level is one chat’s own audited choice, and only a person changes it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-chat-thinking-'));
  const runtime = await createRuntime(directory, {
    models: answering(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { preferences } = runtime;
  const bot = runtime.createBot({ name: 'PA' });
  const main = await runtime.desks.ensure(bot.id, 'owner');
  const side = await runtime.createChat(bot.id, 'Side chat');
  const set = (value: unknown, expectedRevision: number, actor = 'human') =>
    preferences.change(
      {
        botId: bot.id,
        chatId: main.id,
        setting: 'chat_thinking',
        value,
        expectedRevision,
      },
      actor,
      { account: 'owner' },
    );
  assert.deepEqual(preferences.chatThinking(main.id), {
    override: null,
    revision: 0,
  });
  assert.throws(() => set('low', 0, 'bot'), /Only a person can change the thinking level/);
  assert.throws(() => set('extreme', 0), /Choose low, medium or high/);
  const { revision } = set('low', 0);
  assert.deepEqual(preferences.chatThinking(main.id), {
    override: 'low',
    revision,
  });
  assert.equal(preferences.chatThinking(side.id).override, null, 'a sibling chat is not changed');
  assert.throws(() => set('high', 0), /changed|newer|revision/i, 'a stale edit is refused');
  assert.ok(
    preferences.history(bot.id, main.id).some((row) => row.id === revision),
    'the change is in this chat’s history',
  );
  preferences.undo(
    {
      botId: bot.id,
      chatId: main.id,
      id: revision,
      expectedRevision: revision,
    },
    { account: 'owner' },
  );
  assert.equal(preferences.chatThinking(main.id).override, null, 'Undo goes back to automatic');
});
