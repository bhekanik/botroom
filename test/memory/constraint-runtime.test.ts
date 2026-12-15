import test, { after } from 'node:test';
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
import type { Person } from '../../server/access/index.ts';

const B = 'account:b-account';

function models(calls: string[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const text = JSON.stringify(messages);
    calls.push(text);
    const has = (name: string) =>
      messages.some((message) => message.role === 'toolResult' && message.toolName === name);
    const call: [string, JsonObject] | null =
      /stop emailing|do not email/.test(text) && !has('remember_constraint')
        ? ['remember_constraint', { text: 'Do not email clients on Fridays.' }]
        : null;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: has('remember_constraint') ? 'Noted.' : 'All right.' }],
      stopReason: call ? 'toolUse' : 'stop',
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

const calls: string[] = [];
let shared: { runtime: Awaited<ReturnType<typeof createRuntime>>; dir: string } | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});
let bots = 0;
async function world() {
  if (!shared) {
    const dir = await mkdtemp(join(tmpdir(), 'constraint-'));
    const runtime = await createRuntime(dir, {
      models: models(calls),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    shared = { runtime, dir };
  }
  const bot = shared.runtime.createBot(
    { name: `PA ${++bots}`, instructions: 'Personal assistant.' },
    'owner',
  );
  return { runtime: shared.runtime, chat: await shared.runtime.createChat(bot.id, 'Desk') };
}

test(
  'the person’s own message records a constraint, and the next prompt carries it',
  { timeout: 60000 },
  async () => {
    const { runtime, chat } = await world();
    const send = async (text: string) =>
      (
        await runtime.submit(chat.id, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);
    await send('stop emailing clients on Fridays, please');
    const active = runtime.constraints.forChat(chat.id, 'owner');
    assert.equal(active.length, 1);
    assert.equal(active[0]!.text, 'Do not email clients on Fridays.');
    const from = calls.length;
    await send('what are my constraints?');
    assert.ok(calls.length > from);
    for (const text of calls.slice(from))
      assert.match(
        text,
        /<constraints>(?:(?!<\/constraints>).)*Do not email clients on Fridays\.(?:(?!<\/constraints>).)*<\/constraints>/,
        'the next prompt carries the constraint',
      );
  },
);

test(
  'a group room, another account and another account’s chat on a shared bot cannot record one',
  { timeout: 60000 },
  async () => {
    const { runtime, chat } = await world();
    const { botId } = runtime.store.chat(chat.id);
    runtime.setPeople(() =>
      ['owner', B].map((key) => fake<Person>({ key, name: key, email: `${key}@example.test` })),
    );
    runtime.privacy.share({
      subject: 'bot',
      id: botId,
      person: B,
      shared: true,
      actor: 'owner',
      actionId: randomUUID(),
    });
    const theirs = await runtime.createChat(botId, 'Theirs', null, B);
    const room = runtime.groupRunner.create({
      account: 'owner',
      name: 'Room',
      people: [B],
      botIds: [botId],
      persistent: true,
      actionId: randomUUID(),
    });
    await runtime.groupRunner.post({
      groupId: room.id,
      account: 'owner',
      content: `@${runtime.store.bot(botId).name} hello`,
      requestId: randomUUID(),
    });
    const deadline = Date.now() + 10_000;
    let backing: string | null = null;
    while (
      !(backing = runtime.groups.backingChat(room.id, botId)) ||
      !runtime.store.latestRun(backing) ||
      runtime.store.run(backing)
    ) {
      assert.ok(Date.now() < deadline, 'the bot did not answer in the room');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    for (const [chatId, account] of [
      [chat.id, B],
      [theirs.id, B],
      [theirs.id, 'owner'],
      [backing, 'owner'],
      [backing, B],
    ] as const)
      assert.throws(
        () => runtime.constraints.add(chatId, account, { text: 'No.' }, { account, human: true }),
        /owner’s own private chat/,
        `${chatId} ${account}`,
      );
    assert.equal(
      runtime.store.db.prepare('SELECT COUNT(*) AS n FROM constraints WHERE botId=?').get(botId)!.n,
      0,
    );
  },
);

test('an automatic run cannot record a constraint', { timeout: 60000 }, async () => {
  const { runtime, chat } = await world();
  const submission = await runtime.submit(
    chat.id,
    'stop emailing clients on Fridays',
    randomUUID(),
    null,
    { source: 'internal', account: 'owner' },
  );
  await submission.wait(ctx);
  assert.deepEqual(runtime.constraints.forChat(chat.id, 'owner'), []);
  const entries = (await runtime.monitor(chat.id)).entries;
  const result = entries
    .flatMap((entry) => entry.model ?? [])
    .find((message) => message.role === 'toolResult' && message.toolName === 'remember_constraint');
  assert.ok(result, 'the model tried the tool');
  assert.match(JSON.stringify(result.content), /own message/);
});
