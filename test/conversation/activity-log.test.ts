import { test, after } from 'node:test';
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
import { filterSnapshot } from '../../server/application/privacy-routes.ts';
import { visibleToolLine } from '../../server/conversation/record/activity-log.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { Runtime } from '../../server/runtime/compose.ts';

const B = 'account:b-account';

function delegatingModels(seenSystemPrompts?: Array<{ child: boolean; systemPrompt: string }>) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const user = String(
      JSON.stringify(context.messages.findLast((m) => m.role === 'user')?.content),
    );
    const child = user.includes('Request from bot');
    const systemMessage = context.messages.find((m) => (m as { role: string }).role === 'system');
    const systemText = [
      typeof context.systemPrompt === 'string' ? context.systemPrompt : '',
      systemMessage ? JSON.stringify(systemMessage) : '',
    ].join('\n');
    seenSystemPrompts?.push({ child, systemPrompt: systemText });
    const asked = /Ask (\S+)/.exec(user)?.[1];
    const call = !child && asked && !context.messages.some((m) => m.role === 'toolResult');
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'message_bot',
              arguments: { bot: asked, message: 'Check the numbers.' },
            },
          ]
        : [{ type: 'text', text: child ? 'Numbers checked.' : 'Done.' }],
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
  return models;
}

let shared: Promise<{ runtime: Runtime; dir: string }> | null = null;
async function workspace() {
  shared ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'activity-log-'));
    const runtime = await createRuntime(dir, {
      models: delegatingModels(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    });
    return { runtime, dir };
  })();
  const { runtime } = await shared;
  const send = async (chatId: string, text: string, account = 'owner') =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  const lines = (chatId: string) =>
    runtime.store
      .activity()
      .filter((row) => row.chatId === chatId && row.kind === 'tool')
      .map((row) => row.text);
  const activityFor = async (account: string) =>
    filterSnapshot(await runtime.snapshot(), runtime, runtime.privacy, account).activity;
  return { runtime, send, lines, activityFor };
}
after(async () => {
  if (!shared) return;
  const { runtime, dir } = await shared;
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

test('a viewer who can’t see the teammate gets the plain line, with nothing of the name left, even when a name holds the separator', () => {
  const row = (text: string) => ({ id: 1, chatId: 'c', kind: 'tool', text, created: 'now' });
  assert.equal(
    visibleToolLine(row('DevBot → message_bot → Researcher'), new Set(['researcher'])).text,
    'DevBot → message_bot → Researcher',
  );
  assert.equal(
    visibleToolLine(row('DevBot → message_bot → Researcher'), new Set(['devbot'])).text,
    'DevBot → message_bot',
  );
  assert.equal(
    visibleToolLine(
      row('DevBot → message_bot → Secret → message_bot → Researcher'),
      new Set(['researcher']),
    ).text,
    'DevBot → message_bot',
  );
  assert.equal(
    visibleToolLine(row('A → B → message_bot → Researcher'), new Set(['researcher'])).text,
    'A → B → message_bot → Researcher',
  );
  assert.equal(visibleToolLine(row('DevBot → remember'), new Set()).text, 'DevBot → remember');
  const other = {
    id: 2,
    chatId: null,
    kind: 'bot',
    text: 'Created X → message_bot → Y',
    created: 'now',
  };
  assert.equal(visibleToolLine(other, new Set()), other, 'only tool lines are rewritten');
});

test(
  'two accounts: the teammate’s name reaches only the account that can see that bot',
  { timeout: 20000 },
  async (t) => {
    const { runtime, send, lines, activityFor } = await workspace();
    const lead = runtime.createBot({ name: 'Lead' });
    const aide = runtime.createBot({ name: 'Aide' });
    runtime.store.db
      .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
      .run(lead.id, B, Date.now());
    const ownerChat = await runtime.createChat(lead.id, 'Numbers', null, 'owner');
    await send(ownerChat.id, 'Ask Aide to check the numbers.', 'owner');
    assert.deepEqual(lines(ownerChat.id), ['Lead → message_bot → Aide']);
    const textsFor = async (account: string, chatId = ownerChat.id) =>
      (await activityFor(account)).filter((row) => row.chatId === chatId).map((row) => row.text);
    assert.deepEqual(await textsFor('owner'), ['Lead → message_bot → Aide']);
    assert.deepEqual(await textsFor(B), [], 'B can’t see the owner’s chat');

    const theirChat = await runtime.createChat(lead.id, 'Theirs', null, B);
    await send(theirChat.id, 'Ask Aide to check the numbers.', B);
    assert.deepEqual(lines(theirChat.id), []);
    assert.ok(
      (await activityFor(B)).every((row) => !row.text.includes('Aide')),
      JSON.stringify(await activityFor(B)),
    );

    runtime.store.db
      .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
      .run(aide.id, B, Date.now());
    const later = await runtime.createChat(lead.id, 'Later', null, B);
    await send(later.id, 'Ask Aide to check the numbers.', B);
    assert.deepEqual(await textsFor(B, later.id), ['Lead → message_bot → Aide']);
    runtime.botNames.rename({ botId: aide.id, name: 'Checked' });
    assert.deepEqual(
      await textsFor(B, later.id),
      ['Lead → message_bot → Aide'],
      'a former name of a bot B sees',
    );
    const falseScheduledErrors = runtime.store
      .activity()
      .filter(
        (row) =>
          row.kind === 'error' && row.text.includes('Scheduled run ended without run_outcome'),
      );
    assert.deepEqual(falseScheduledErrors, []);
  },
);

test(
  'inline message_bot during a voice call receives live_voice_call and logs no scheduled outcome error',
  { timeout: 20000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'voice-delegate-'));
    const seen: Array<{ child: boolean; systemPrompt: string }> = [];
    const runtime = await createRuntime(dir, {
      models: delegatingModels(seen),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const lead = runtime.createBot({ name: 'Lead' });
    const aide = runtime.createBot({ name: 'Aide' });
    const chat = await runtime.createChat(lead.id, 'Voice', null, 'owner');
    await (
      await runtime.submit(
        chat.id,
        'Ask Aide to check the numbers.',
        `voice_${randomUUID()}`,
        null,
        {
          source: 'owner',
          words: 'person',
          account: 'owner',
        },
      )
    ).wait(ctx);
    const childPrompts = seen.filter((entry) => entry.child).map((entry) => entry.systemPrompt);
    assert.ok(childPrompts.length >= 1);
    assert.match(childPrompts[0]!, /<live_voice_call>/);
    const falseScheduledErrors = runtime.store
      .activity()
      .filter(
        (row) =>
          row.kind === 'error' && row.text.includes('Scheduled run ended without run_outcome'),
      );
    assert.deepEqual(falseScheduledErrors, []);
  },
);
