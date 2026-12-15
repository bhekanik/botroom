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
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { fake } from '../support/fake.ts';
import { completionSheetWorker } from '../support/completion-sheet-worker.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

const PHONE = 'https://fcm.googleapis.com/send/phone';
const MEMBER = 'account:member';
const REPLY = 'The sheet is ready: pick the second flat.';
const models = () => {
  const set = createModels();
  set.setProvider(openaiProvider());
  set.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((message) => message.role === 'user');
    const current = context.messages.slice(last + 1);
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
    const tool: { name: string; arguments: JsonObject } | null = !sheet
      ? {
          name: 'sheet_create',
          arguments: {
            title: 'Flat comparison',
            values: [
              ['Flat', 'Pick'],
              ['Second flat', 'Recommended'],
            ],
          },
        }
      : !outcome
        ? {
            name: 'run_outcome',
            arguments: {
              outcome: 'done',
              reason: 'The comparison sheet exists.',
              evidence: link ?? '',
              pick: 'Second flat',
            },
          }
        : null;
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: tool
        ? [{ type: 'toolCall', id: randomUUID(), ...tool }]
        : [{ type: 'text', text: REPLY }],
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
const until = async (condition: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (condition()) return true;
  return false;
};

const sent: { endpoint: string; payload: { kind: string; botName: string; url: string } }[] = [];
let world: ReturnType<typeof build> | null = null;
const build = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-push-on-finish-'));
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    keySecret: 'a-test-secret-that-is-long-enough',
    push: {
      sessionActive: () => true,
      send: fake<NonNullable<NonNullable<RuntimeOptions['push']>['send']>>(
        async (subscription, payload) => {
          sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
          return { statusCode: 201 };
        },
      ),
    },
  });
  completionSheetWorker(runtime);
  for (const [account, endpoint] of [
    [WORKSPACE_OWNER, PHONE],
    [MEMBER, 'https://fcm.googleapis.com/send/member'],
  ] as const) {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    runtime.push.subscribe(account, 'session', {
      endpoint,
      keys: {
        p256dh: ecdh.getPublicKey().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    });
  }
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

const ask = async (
  runtime: Runtime,
  chat: { id: string },
  requestId: string,
  parent: Parameters<Runtime['submit']>[3] = null,
  options: Parameters<Runtime['submit']>[4] = { source: 'owner', words: 'person' },
) => {
  const submission = await runtime.submit(
    chat.id,
    'Compare the six flats in a sheet',
    requestId,
    parent,
    options,
  );
  await submission.wait(BACKGROUND_CONTEXT);
  await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
};

test(
  'a request ends with the person away: one push with the bot’s name and reply text; watching sends none; two runs of one request send one',
  { timeout: 20000 },
  async () => {
    const { runtime } = await workspace();
    const bot = runtime.createBot({ name: 'ButlerBot' });

    const away = await runtime.createChat(bot.id);
    await ask(runtime, away, 'away-1');
    assert.ok(await until(() => sent.length === 1), 'a push should go out');
    assert.equal(sent[0]!.payload.kind, 'result');
    assert.equal(sent[0]!.payload.botName, 'ButlerBot');
    assert.match(
      sent[0]!.payload.url,
      new RegExp(`^/b/${bot.id}/c/${away.id}(\\?card=message-.+)?$`),
    );
    assert.equal((sent[0]!.payload as { body?: string }).body, REPLY);

    const watching = await runtime.createChat(bot.id);
    const release = runtime.presence.connected(WORKSPACE_OWNER);
    runtime.presence.report(WORKSPACE_OWNER, 'tab-1', watching.id);
    await ask(runtime, watching, 'watching-1');
    await pause(300);
    assert.equal(sent.length, 1, 'no push while the person watches');
    const other = await runtime.createChat(bot.id);
    await ask(runtime, other, 'other-1');
    assert.ok(await until(() => sent.length === 2), 'watching another chat is away from this one');
    release();

    const sliced = await runtime.createChat(bot.id);
    const first = await runtime.submit(
      sliced.id,
      'Compare the six flats in a sheet',
      'sliced-1',
      null,
      { source: 'owner', words: 'person' },
    );
    const root = runtime.store.latestRun(sliced.id);
    runtime.store.db
      .prepare(
        "INSERT INTO action_continuations(id,kind,referenceId,chatId,rootRunId,deadline,status,content) VALUES ('decision:pending-card-1','decision','pending-card-1',?,?,?,'pending',NULL)",
      )
      .run(sliced.id, root!.rootRunId, root!.deadline);
    await first.wait(BACKGROUND_CONTEXT);
    await until(() => runtime.store.latestRun(sliced.id)?.status === 'completed');
    await pause(300);
    assert.equal(sent.length, 2, 'a run that waits on a result is not the end of the request');
    runtime.store.db
      .prepare(
        "UPDATE action_continuations SET status='delivered' WHERE id='decision:pending-card-1'",
      )
      .run();
    await ask(runtime, sliced, 'sliced-2', root, { source: 'internal' });
    assert.ok(await until(() => sent.length === 3), 'the request ended');
    await ask(runtime, sliced, 'sliced-3', root, { source: 'internal' });
    await pause(300);
    assert.equal(sent.length, 3, 'one push per request, however many runs it took');
  },
);

test('an ask in a private chat reaches only the account whose chat it is', async () => {
  const { runtime } = await workspace();
  sent.length = 0;
  const bot = runtime.createBot({ name: 'PrivateBot' });
  const chat = await runtime.createChat(bot.id);
  runtime.settingCards.request({ chatId: chat.id, requestId: 'timezone' });
  await runtime.push.scan();
  assert.ok(await until(() => sent.length > 0));
  assert.deepEqual(
    sent.map(({ endpoint, payload }) => [endpoint, payload.kind]),
    [[PHONE, 'needs-you']],
  );
});
