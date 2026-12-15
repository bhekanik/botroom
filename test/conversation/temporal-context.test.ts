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
import { withTemporalContext } from '../../server/conversation/prompt/temporal-context.ts';
import { formatStamp } from '../../server/tools/datetime.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, Message, TextContent } from '@earendil-works/pi-ai';

import type { RequestMessage } from '../../server/conversation/index.ts';

type ModelRequest = { messages: Message[]; system: string };

const DAY = 24 * 60 * 60 * 1000;
const WINTER = Date.parse('2026-11-05T14:03:27Z');
const text = (content: string | readonly { type: string; text?: string }[]) =>
  typeof content === 'string'
    ? content
    : content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

test('each request is a byte-identical prefix of the next, so prompt caching keeps the history', () => {
  const user = { role: 'user', content: 'go', timestamp: WINTER };
  const first = withTemporalContext([user], { now: WINTER + 200, timezone: 'Europe/London' });
  const reply = {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 't', name: 'x', arguments: {} }],
    timestamp: WINTER + 250,
  };
  const result = {
    role: 'toolResult',
    toolCallId: 't',
    toolName: 'x',
    content: [{ type: 'text', text: 'r' }],
    isError: false,
    timestamp: WINTER + 900,
  };
  const second = withTemporalContext([user, reply, result], {
    now: WINTER + 950,
    timezone: 'Europe/London',
  });
  assert.deepEqual(second.slice(0, 1), first);
  const later = withTemporalContext([user, reply, result], {
    now: WINTER + DAY,
    timezone: 'Europe/London',
  });
  assert.deepEqual(later.slice(0, 2), second.slice(0, 2));
  assert.match(text(later[2]!.content), /\[Now: Fri 6 Nov 2026 14:03 GMT/);
});

function delayedRun(clock: { now: number }, requests: ModelRequest[]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    requests.push({
      messages: structuredClone(context.messages),
      system: (context.messages as RequestMessage[])
        .filter((m) => m.role === 'system' && m.sections)
        .map((m) => m.sections!.botroom ?? '')
        .join('\n'),
    });
    const plan: AssistantMessage['content'] =
      requests.length === 1
        ? [{ type: 'toolCall', id: randomUUID(), name: 'datetime', arguments: {} }]
        : [{ type: 'text', text: 'It was asked yesterday.' }];
    if (requests.length === 1) clock.now += DAY;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: plan,
      stopReason: requests.length === 1 ? 'toolUse' : 'stop',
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

test('a run resumed a day later sees the message sent yesterday and Now today; storage is unchanged', async (t) => {
  const clock = { now: Date.now() },
    requests: ModelRequest[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-temporal-'));
  const runtime = await createRuntime(dir, {
    models: delayedRun(clock, requests),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted', input: ['text'] }],
    clock: () => clock.now,
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  runtime.store.setTimezone('Europe/London', { actor: 'human' });
  const bot = runtime.createBot({ name: 'Planner', instructions: 'Plans the week.' });
  const chat = await runtime.createChat(bot.id);
  const sentAt = Date.now();
  await (
    await runtime.submit(chat.id, 'What should I do tomorrow?', randomUUID(), null, {
      source: 'owner',
      words: 'person',
    })
  ).wait(ctx);

  assert.equal(requests.length, 2);
  assert.match(requests[0]!.system, /latest "Now" line is the current time/);
  assert.doesNotMatch(
    requests[0]!.system,
    /\b20\d\d\b.*\d{2}:\d{2}/,
    'no clock in the system prompt, so it stays cached',
  );
  const day2 = requests[1]!.messages;
  const user = day2.find((m) => m.role === 'user')!;
  const stored = (await runtime.monitor(chat.id)).entries
    .flatMap((e) => e.model || [])
    .find((m) => m.role === 'user')!;
  assert.equal(
    stored.content,
    'What should I do tomorrow?',
    'the transcript keeps the person’s exact words',
  );
  assert.match(
    text(user.content),
    new RegExp(
      `^\\[sent ${(RegExp as RegExpConstructor & { escape(text: string): string }).escape(formatStamp(stored.timestamp!, 'Europe/London'))}\\]\\nWhat should I do tomorrow\\?`,
    ),
  );
  assert.ok(Math.abs(stored.timestamp! - sentAt) < 60_000, 'the stamp is when the person sent it');
  const tail = day2.at(-1)!;
  assert.equal(tail.role, 'toolResult');
  assert.ok(
    text(tail.content).endsWith(
      `[Now: ${formatStamp(clock.now, 'Europe/London')} (Europe/London)]`,
    ),
    'the resumed request sees today',
  );
  assert.equal(
    JSON.parse((tail.content[0] as TextContent).text).now.local,
    formatStamp(clock.now, 'Europe/London'),
    'the datetime tool reads the same clock',
  );
  assert.notEqual(
    formatStamp(stored.timestamp!, 'Europe/London').slice(0, 10),
    formatStamp(clock.now, 'Europe/London').slice(0, 10),
  );
});
