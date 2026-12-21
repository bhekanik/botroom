import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import { RequestEnd } from '../../server/conversation/turn/request-end.ts';
import { DatabaseSync } from 'node:sqlite';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { fake } from '../support/fake.ts';
import { completionSheetWorker } from '../support/completion-sheet-worker.ts';
import type { AssistantMessage, JsonObject, TextContent } from '@earendil-works/pi-ai';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

const PLAN = 'On it. I’ll compare the six flats in a sheet.';
const RESULT = 'The second flat wins: R12,400, closest to the station.';
let mode = { first: PLAN, after: RESULT };
const asked: string[] = [],
  askedModels: string[] = [];
const models = () => {
  const set = createModels();
  set.setProvider(openaiProvider());
  set.streamSimple = (model, context) => {
    const last = context.messages.findLast((message) => message.role === 'user');
    const words =
      typeof last?.content === 'string'
        ? last.content
        : (last?.content?.map((part) => (part as TextContent).text ?? '').join('') ?? '');
    const conversation = !context.systemPrompt && context.messages[0]?.role === 'system';
    if (conversation) {
      asked.push(words);
      askedModels.push(`${model.provider}/${model.id}`);
    }
    const resultAsk = /the person has seen no result/.test(words),
      repair = /last turn stopped without run_outcome/.test(words);
    const plain = context.messages.some(
      (message) =>
        message.role === 'user' && JSON.stringify(message.content).includes('Find the total'),
    );
    if (conversation && plain && resultAsk)
      assert.equal(sent.length, 0, 'the ordinary result ask precedes the push');
    const finishing = conversation && !plain && (resultAsk || repair || mode.first === RESULT);
    const current = context.messages.slice(context.messages.lastIndexOf(last!));
    const sheet = context.messages.find(
      (message) =>
        message.role === 'toolResult' && message.toolName === 'sheet_create' && !message.isError,
    );
    const link = /"link"\s*:\s*"([^"]+)"/.exec(
      JSON.stringify(sheet?.content ?? []).replace(/\\"/g, '"'),
    )?.[1];
    const outcome = current.some(
      (message) =>
        message.role === 'toolResult' && message.toolName === 'run_outcome' && !message.isError,
    );
    const tool: { name: string; arguments: JsonObject } | null = !finishing
      ? null
      : !sheet
        ? {
            name: 'sheet_create',
            arguments: {
              title: 'Six flats',
              values: [
                ['Flat', 'Rent'],
                ['Second flat', 12400],
              ],
            },
          }
        : !outcome
          ? {
              name: 'run_outcome',
              arguments: {
                outcome: 'done',
                reason: 'The comparison sheet is ready.',
                evidence: link ?? '',
                pick: 'The second flat',
              },
            }
          : null;
    const text = resultAsk || repair ? mode.after : mode.first;
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: tool ? [{ type: 'toolCall', id: randomUUID(), ...tool }] : [{ type: 'text', text }],
      stopReason: tool ? 'toolUse' : 'stop',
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
  return set;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition: () => unknown, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20))
    if (await condition()) return true;
  return false;
};

const sent: unknown[] = [];
let world: ReturnType<typeof build> | null = null;
const build = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-result-comes-'));
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [
      { provider: 'openai', id: 'gpt-4.1', name: 'Fixture' },
      { provider: 'openai', id: 'gpt-4.1-mini', name: 'Other' },
    ],
    keySecret: 'a-test-secret-that-is-long-enough',
    push: fake<NonNullable<RuntimeOptions['push']>>({
      sessionActive: () => true,
      send: async (subscription, payload) => {
        sent.push(JSON.parse(payload));
        return { statusCode: 201 };
      },
    }),
  });
  completionSheetWorker(runtime);
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  runtime.push.subscribe(WORKSPACE_OWNER, 'session', {
    endpoint: 'https://fcm.googleapis.com/send/phone',
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
  return {
    runtime,
    close: async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
};
const workspace = () => (world ??= build());
after(async () => {
  if (world) await (await world).close();
});

const runsOf = (runtime: Runtime, chatId: string) =>
  runtime.store.db
    .prepare(
      'SELECT id,requestId,rootRunId,status FROM runs WHERE chatId=? ORDER BY created, rowid',
    )
    .all(chatId) as { id: string; requestId: string; rootRunId: string; status: string }[];
test(
  'an unrecognized request keeps its one ordinary result ask and answered model',
  { timeout: 20000 },
  async () => {
    const { runtime } = await workspace(),
      bot = runtime.createBot({ name: 'Plain result' }),
      chat = await runtime.createChat(bot.id);
    mode = { first: 'On it. I will find the total.', after: 'The total is 42.' };
    sent.length = 0;
    const asksBefore = asked.filter((words) => /the person has seen no result/.test(words)).length;
    await (
      await runtime.submit(chat.id, 'Find the total for these numbers.', 'plain-total', null, {
        source: 'owner',
        words: 'person',
        model: { provider: 'openai', model: 'gpt-4.1-mini' },
      })
    ).wait(BACKGROUND_CONTEXT);
    assert.ok(
      await until(() =>
        runsOf(runtime, chat.id).some(
          (run) => run.requestId === 'plain-total-result' && run.status === 'completed',
        ),
      ),
    );
    assert.equal(runsOf(runtime, chat.id).length, 2);
    assert.equal(
      asked.filter((words) => /the person has seen no result/.test(words)).length,
      asksBefore + 1,
    );
    assert.equal(
      askedModels[asked.findLastIndex((words) => /the person has seen no result/.test(words))],
      'openai/gpt-4.1-mini',
    );
    assert.ok(await until(() => sent.length === 1));
    await pause(300);
    assert.equal(runsOf(runtime, chat.id).length, 2);
    const answered = await runtime.createChat(bot.id);
    mode = { first: 'The total is 42.', after: 'No result ask is needed.' };
    await (
      await runtime.submit(
        answered.id,
        'Find the total for these numbers.',
        'plain-answered',
        null,
        { source: 'owner', words: 'person' },
      )
    ).wait(BACKGROUND_CONTEXT);
    await pause(400);
    assert.deepEqual(
      runsOf(runtime, answered.id).map((run) => run.requestId),
      ['plain-answered'],
    );
    assert.equal(
      asked.filter((words) => /the person has seen no result/.test(words)).length,
      asksBefore + 1,
    );
  },
);

test('RequestEnd surfaces an explicit failure notice when a result-ask run finishes with no visible reply', async () => {
  const pushed: Array<{ target: string | null; body?: string }> = [];
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, status TEXT)');
  db.prepare("INSERT INTO runs VALUES ('run-result-ask', 'completed')").run();
  const requestEnd = new RequestEnd({
    store: {
      db,
      chat: () => ({
        id: 'chat-1',
        botId: 'bot-1',
        title: 'Desk',
        parentId: null,
        rootId: 'chat-1',
        created: '2026-12-21T00:00:00Z',
        lineage: ['chat-1'],
      }),
      thread: () => ({
        chatId: 'chat-1',
        botId: 'bot-1',
        kind: 'desk',
        audience: 'owner',
        createdAt: 0,
      }),
    },
    push: {
      finished: (end) => {
        pushed.push({ target: end.target, body: end.body });
        return true;
      },
    },
    requesters: { root: () => 'owner' },
    origin: () => 'owner',
    pending: () => [],
    openContinuations: () => false,
    resultOwed: async () => true,
    describeResult: async () => ({}),
    askForResult: () => {},
  });
  await requestEnd.ended('chat-1', {
    id: 'run-result-ask',
    rootRunId: 'run-root',
    requestId: 'voice_req-result',
  });
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0]!.target, 'work-status');
  assert.equal(pushed[0]!.body, 'That request did not finish with a reply.');
});
