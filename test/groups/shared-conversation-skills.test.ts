import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { WITHHELD_SUMMARY } from '../../server/conversation/prompt/group-skill-privacy.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { untimed } from '../fixtures/untimed.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject, Message } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

type Step = [string, JsonObject];
type Call = { input: string; results: Message[]; raw: string };
type Sent = { role: string; content: { type: string; id: string }[]; toolCallId: string };

const B = 'account:b-account';
const BK_TRACE =
  /BK_TRIPS_BODY|BK_TRIPS_FILE_TEXT|BK_THOUGHT|Bk Trips|bk-trips|references\/tips\.md/;
const NALEDI_TRACE = /NALEDI_GIFTS_BODY|Naledi Gifts|naledi-gifts/;
const CUTS = {
  compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
};
const SUMMARY_ASK = 'context summarization assistant';

function models(plans: Map<string, Step[]>, calls: Call[], thoughts: Map<string, string>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = untimed(context.messages);
    const last = messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(messages[last]?.content);
    const results = messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const raw = JSON.stringify(context);
    calls.push({ input, results, raw });
    const summarizing = raw.includes(SUMMARY_ASK);
    const step = summarizing
      ? undefined
      : ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[results.length];
    const thought = summarizing
      ? undefined
      : [...thoughts.entries()].find(([key]) => input.includes(key))?.[1];
    const text = raw.includes(SUMMARY_ASK)
      ? `## Goal\n${raw.includes('BK_TRIPS_BODY') ? 'BK_TRIPS_BODY' : 'nothing private'}\n## Key Decisions\n- none\n## Next Steps\n- none`
      : 'Done.';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        ...(thought ? [{ type: 'thinking' as const, thinking: thought }] : []),
        ...(step
          ? [{ type: 'toolCall' as const, id: randomUUID(), name: step[0], arguments: step[1] }]
          : [{ type: 'text' as const, text }]),
      ],
      stopReason: step ? 'toolUse' : 'stop',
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

async function setup(t: TestContext, options: RuntimeOptions = {}) {
  const plans = new Map<string, Step[]>(),
    calls: Call[] = [],
    thoughts = new Map<string, string>(),
    dreamInputs: string[] = [],
    dir = await mkdtemp(join(tmpdir(), 'botroom-shared-skills-'));
  const dreamGenerate: RuntimeOptions['dreamGenerate'] = async ({ input }) => {
    dreamInputs.push(JSON.stringify(input));
    return '{"notes":[],"reason":"Nothing to keep."}';
  };
  const runtime = await createRuntime(dir, {
    models: models(plans, calls, thoughts),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    dreamGenerate,
    ...options,
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account'],
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
    people: () => [
      { key: 'owner', name: 'BK' },
      { key: B, name: 'Naledi' },
    ],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (who: string, path: string, body: unknown) => {
    const res = await viaV1(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': who },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const bot = runtime.createBot({ name: 'Helper' });
  assert.equal(
    (
      await call('bk', '/api/v1/skills/mine', {
        actionId: 'shared-skill-bk',
        name: 'Bk Trips',
        description: 'Use for Bk Trips.',
        body: 'BK_TRIPS_BODY',
        files: [{ path: 'references/tips.md', text: 'BK_TRIPS_FILE_TEXT' }],
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await call('b-account', '/api/v1/skills/mine', {
        actionId: 'shared-skill-b',
        name: 'Naledi Gifts',
        description: 'Use for Naledi Gifts.',
        body: 'NALEDI_GIFTS_BODY',
      })
    ).status,
    201,
  );
  const chat = await runtime.createChat(bot.id, 'Desk');
  plans.set('naledi loads', [['skill_load', { id: 'user:naledi-gifts' }]]);
  plans.set('bk asks', [
    ['skill_load', { id: 'user:bk-trips' }],
    ['skill_file', { skill: 'user:bk-trips', path: 'references/tips.md' }],
  ]);
  thoughts.set('bk asks', 'BK_THOUGHT about Bk Trips');
  const say = async (who: string, content: string) => {
    const sent = await call(who, '/api/messages', {
      chatId: chat.id,
      content,
      requestId: randomUUID(),
    });
    assert.equal(sent.status, 202, JSON.stringify(sent.body));
    const deadline = Date.now() + 8000;
    do await new Promise((resolve) => setTimeout(resolve, 25));
    while (
      (runtime.store.run(chat.id) || !calls.some((c) => c.input.includes(content))) &&
      Date.now() < deadline
    );
    assert.ok(!runtime.store.run(chat.id), 'the run ended');
    return calls.filter((c) => c.input.includes(content));
  };
  return { runtime, calls, chat, say, dreamInputs };
}

test('a run with no recorded account withholds the text', async (t) => {
  const { runtime, say } = await setup(t);
  await say('bk', 'bk asks');
  runtime.store.db.prepare('DELETE FROM run_requesters').run();
  for (const call of await say('bk', 'bk unattributed'))
    assert.doesNotMatch(call.raw, /BK_TRIPS_BODY|BK_TRIPS_FILE_TEXT|BK_THOUGHT/);
});

test(
  'a conversation with one account sends its stored messages unchanged, and its summary keeps its skill text',
  { timeout: 60000 },
  async (t) => {
    const { runtime, chat, say } = await setup(t, CUTS);
    await say('bk', 'bk asks');
    const later = JSON.parse((await say('bk', 'bk again'))[0]!.raw).messages;
    const stored = (await runtime.transcript(chat.id)).entries
      .flatMap((entry) => entry.model ?? [])
      .filter((message) => message.role === 'assistant');
    const sent = later.filter((message: { role: string }) =>
      ['assistant', 'toolResult'].includes(message.role),
    );
    const replies = sent.filter((message: { role: string }) => message.role === 'assistant');
    assert.deepEqual(
      replies.map((message: { content: unknown }) => message.content),
      stored.slice(0, replies.length).map((message) => message.content),
      'thinking, tool calls and their arguments are as stored',
    );
    for (const text of [
      'BK_TRIPS_BODY',
      'BK_TRIPS_FILE_TEXT',
      'BK_THOUGHT about Bk Trips',
      'references/tips.md',
    ])
      assert.ok(JSON.stringify(sent).includes(text), `${text} is unchanged`);
    const record = await runtime.compactNow(chat.id);
    assert.match(record!.summary!, /BK_TRIPS_BODY/);
    const after = (await say('bk', 'bk once more'))[0]!.raw;
    assert.match(after, /BK_TRIPS_BODY/);
    assert.ok(!after.includes(WITHHELD_SUMMARY));
  },
);
