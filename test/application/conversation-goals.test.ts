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
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ConversationId } from '@earendil-works/pi-durable';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Deferred = { promise: Promise<unknown>; resolve: (value?: unknown) => void };
type Lab = {
  directory: string;
  models: ReturnType<typeof createModels>;
  options: RuntimeOptions;
  runtime: Runtime;
};
type Recorded = { messages: [{ sections: { conversation_goals: string } }, ...unknown[]] };

const main = [
  { text: 'Find the cause', status: 'in_progress' },
  { text: 'Verify the fix', status: 'pending' },
];
const textOf = (
  message: { content?: string | { type: string; text?: string }[] | null } | undefined,
) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');

let shared: Promise<Lab> | undefined,
  control: { requests: Recorded[]; entered: Deferred; heldGoal: Deferred };
const lab = () =>
  (shared ??= (async () => {
    const directory = await mkdtemp(join(tmpdir(), 'botroom-conversation-goals-'));
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, request, options) => {
      const { requests, entered, heldGoal } = control;
      requests.push(request as Recorded);
      const stream = createAssistantMessageEventStream();
      const user = textOf(request.messages.findLast((m) => m.role === 'user'));
      const result = (
        content: AssistantMessage['content'],
      ): AssistantMessage & { stopReason: 'toolUse' | 'stop' } => ({
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content,
        stopReason: content.some((b) => b.type === 'toolCall') ? 'toolUse' : 'stop',
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
      const finish = (
        message: AssistantMessage & { stopReason: 'toolUse' | 'stop' | 'aborted' },
      ) => {
        stream.push(
          message.stopReason === 'aborted'
            ? { type: 'error', reason: 'aborted', error: message }
            : { type: 'done', reason: message.stopReason, message },
        );
        stream.end(message);
      };
      if (
        user.includes('Hold checklist update') &&
        request.messages.at(-1)?.role !== 'toolResult'
      ) {
        entered.resolve();
        void heldGoal.promise.then(() =>
          finish(
            result([
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'todo',
                arguments: { items: main.map((item) => ({ ...item, status: 'done' })) },
              },
            ]),
          ),
        );
      } else if (user.includes('Wait while I work')) {
        entered.resolve();
        options!.signal!.addEventListener(
          'abort',
          () => finish({ ...result([]), stopReason: 'aborted' as const }),
          { once: true },
        );
      } else
        queueMicrotask(() => {
          const latest = request.messages.at(-1);
          const summary = textOf(request.messages[0]).startsWith(
            'You are a context summarization assistant',
          );
          const items = summary
            ? null
            : user.includes('Plan main work')
              ? main
              : user.includes('Side question')
                ? [...main, { text: 'Answer the side question', status: 'done' }]
                : null;
          finish(
            result(
              items && latest?.role !== 'toolResult'
                ? [{ type: 'toolCall', id: randomUUID(), name: 'todo', arguments: { items } }]
                : [{ type: 'text', text: 'GOALS_OK' }],
            ),
          );
        });
      return stream;
    };
    const options: RuntimeOptions = {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      recapGenerate: async () => 'They planned work.',
    };
    const lab: Lab = {
      directory,
      models,
      options,
      runtime: await createRuntime(directory, options),
    };
    return lab;
  })());
after(async () => {
  if (!shared) return;
  const { directory, runtime } = await shared;
  await runtime.close();
  await rm(directory, { recursive: true, force: true });
});
const deferred = (): Deferred => {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

async function fixture(t: TestContext) {
  const lab_ = await lab();
  const requests: Recorded[] = [],
    entered = deferred(),
    heldGoal = deferred();
  control = { requests, entered, heldGoal };
  t.after(() => heldGoal.resolve());
  const { runtime: first } = lab_;
  const bot = first.createBot(
    { name: `Planner ${randomUUID().slice(0, 6)}`, instructions: 'Keep the checklist current.' },
    'owner',
  );
  const chat = await first.createChat(bot.id, 'Work', null, 'owner');
  return {
    get runtime() {
      return lab_.runtime;
    },
    requests,
    chat,
    entered: entered.promise,
    releaseGoal: heldGoal.resolve,
    ask: async (content: string) => {
      const outcome = await (
        await lab_.runtime.submit(chat.id, content, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);
      if (outcome.status !== 'done') {
        const view = await lab_.runtime.monitor(chat.id);
        t.diagnostic(
          JSON.stringify({
            outcome,
            activity: lab_.runtime.store.db
              .prepare('SELECT kind,text FROM activity WHERE chatId=? ORDER BY id DESC LIMIT 6')
              .all(chat.id),
            results: view.entries.flatMap((e) =>
              (e.model ?? []).filter((m) => m.role === 'toolResult').map((m) => textOf(m)),
            ),
          }),
        );
      }
      return outcome;
    },
    reopen: async () => {
      await lab_.runtime.close();
      lab_.runtime = await createRuntime(lab_.directory, lab_.options);
    },
    compact: async () => {
      await lab_.runtime.close();
      const storage = await openNodeSqliteStorage(join(lab_.directory, 'pi.sqlite'));
      const harness = await Harness.open(
        storage,
        {
          models: lab_.models,
          registry: createRegistry(),
          settings: { compaction: { keepRecentTokens: 1 } },
        },
        ctx,
      );
      try {
        const conversation = (await harness.conversation(
          chat.id as unknown as ConversationId,
          ctx,
        ))!;
        const taskId = await conversation.compact('Summarize briefly.', ctx);
        const result = await harness.waitForTask(taskId, ctx);
        await conversation.waitForIdle(ctx);
        const entries = await conversation.entries({ order: 'ascending' }, 100, undefined, ctx);
        assert.ok(
          entries.items.some((e) => e.kind === 'pi.compaction'),
          `the real SDK committed a compaction summary: ${JSON.stringify({ result, kinds: entries.items.map((e) => e.kind) })}`,
        );
      } finally {
        await harness.close(ctx);
        lab_.runtime = await createRuntime(lab_.directory, lab_.options);
      }
    },
  };
}

test('Stop pauses the persisted checklist and later context does not silently resume it', async (t) => {
  const h = await fixture(t);
  await h.ask('Plan main work');
  const submitted = await h.runtime.submit(h.chat.id, 'Wait while I work', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await h.entered;
  const original = h.runtime.store.run(h.chat.id);
  await h.runtime.stop(h.chat.id);
  await submitted.wait(ctx);
  assert.equal(
    (
      h.runtime.store.db.prepare('SELECT status FROM runs WHERE id=?').get(original!.id) as {
        status: string;
      }
    ).status,
    'cancelled',
  );
  assert.equal(h.runtime.conversationGoals.forChat(h.chat.id, 'owner')!.paused, true);
  h.requests.length = 0;
  await h.ask('What is left?');
  assert.match(h.requests[0]!.messages[0].sections.conversation_goals, /"paused":true/);
  assert.deepEqual(h.runtime.conversationGoals.forChat(h.chat.id, 'owner')!.items, main);
});

test(
  'a real SDK compaction omitting the checklist still reloads it from the conversation store',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    await h.ask('Plan main work');
    await h.ask('Another turn to compact');
    await h.compact();
    h.requests.length = 0;
    assert.equal((await h.ask('What remains after the summary?')).status, 'done');
    assert.match(h.requests[0]!.messages[0].sections.conversation_goals, /Find the cause/);
    assert.match(h.requests[0]!.messages[0].sections.conversation_goals, /Verify the fix/);
    assert.deepEqual(h.runtime.conversationGoals.forChat(h.chat.id, 'owner')!.items, main);
  },
);
