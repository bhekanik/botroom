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
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai';

import type { Runtime } from '../../server/runtime/compose.ts';

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const text = JSON.stringify(messages);
    const helper = /You are a helper doing a job/.test(text);
    const has = (name: string) =>
      messages.some((message) => message.role === 'toolResult' && message.toolName === name);
    let call: [string, ToolCall['arguments']] | null = null;
    if (helper) {
      if (/try to keep notes/.test(text) && !has('rename_self') && !has('helper_report'))
        call = ['rename_self', { name: 'Made by a helper' }];
      else if (/try to keep notes/.test(text) && !has('remember') && !has('helper_report'))
        call = ['remember', { note: { title: 'Deadline', body: 'The deadline is 12 December.' } }];
      else if (!has('helper_report'))
        call = [
          'helper_report',
          {
            status: 'completed',
            summary: 'The document deadline is 12 December.',
            findings: [
              { text: 'One deadline in section 3.', citation: 'https://example.com/document' },
            ],
            limitations: [],
          },
        ];
    } else if (!has('helper_run')) {
      call = [
        'helper_run',
        {
          task: /try to keep notes/.test(text)
            ? 'try to keep notes and then summarise'
            : 'Summarise the long document',
          mode: 'inline',
          model: { provider: 'openai', id: 'gpt-4.1' },
        },
      ];
    }
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [
            {
              type: 'text',
              text: helper ? 'Reported.' : 'The helper says the deadline is 12 December.',
            },
          ],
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

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'helper-'));
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  runtime.createBot({ name: 'Accounts', instructions: 'A teammate.' }, 'owner');
  const chat = await runtime.createChat(bot.id, 'Desk');
  const send = async (text: string) =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
  return { runtime, bot, chat, send };
}

const helperThread = (runtime: Runtime) =>
  (
    runtime.store.db
      .prepare("SELECT chatId FROM threads WHERE kind='helper' ORDER BY rowid DESC LIMIT 1")
      .get() as { chatId: string } | undefined
  )?.chatId;

test(
  'a helper cannot use the tools that stay with the main bot, and its hidden thread never reaches the UI',
  { timeout: 60000 },
  async (t) => {
    const h = await household(t);
    const before = (
      h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM chats').get() as { n: number }
    ).n;
    await h.send('try to keep notes for me');
    const threadId = helperThread(h.runtime);
    assert.ok(threadId);
    assert.equal(
      h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM chats').get()!.n,
      before + 1,
      'only the helper chat was created',
    );
    const entries = (await h.runtime.monitor(threadId)).entries;
    for (const tool of ['rename_self', 'remember']) {
      const blocked = entries
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult' && message.toolName === tool);
      assert.ok(blocked, 'the helper tried the tool and the runtime answered');
      assert.equal(blocked.isError, true, tool);
      assert.match(JSON.stringify(blocked.content), /stays with your main bot/);
    }
    const report = h.runtime.helpers.forChat(threadId);
    assert.equal(
      report!.summary,
      'The document deadline is 12 December.',
      'the helper still returns its report',
    );
    const snapshot = await h.runtime.snapshot(h.chat.id, 'owner');
    assert.ok(
      !snapshot.chats.some((chat) => chat.id === threadId),
      'the helper thread never reaches the UI',
    );
  },
);
