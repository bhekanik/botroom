import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { MutableModels } from '@earendil-works/pi-ai/models';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type ScriptedModels = MutableModels & { seen: { last: string; user: number }[]; slowed?: boolean };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 600; i++) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

function scripted({
  needs,
  onCall = () => {},
  slowFirst = false,
}: {
  needs: number;
  onCall?: (n: number, users: number) => void;
  slowFirst?: boolean;
}) {
  const m = createModels() as ScriptedModels;
  m.setProvider(openaiProvider());
  m.seen = [];
  m.streamSimple = (model, context) => {
    const last = context.messages.at(-1)!;
    const done = context.messages.filter((x) => x.role === 'toolResult' && !x.isError).length;
    m.seen.push({
      last: last.role,
      user: context.messages.filter((x) => x.role === 'user').length,
    });
    const refused = last.role === 'toolResult' && last.isError;
    const finish = refused || done >= needs;
    if (!finish) onCall(done + 1, m.seen.at(-1)!.user);
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: finish
        ? [{ type: 'text', text: refused ? 'Note: carrying on.' : 'All done.' }]
        : [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'calculate',
              arguments: { expression: `${done}+1` },
            },
          ],
      stopReason: finish ? 'stop' : 'toolUse',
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
    const send = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    if (slowFirst && !m.slowed && !context.systemPrompt && last.role === 'user') {
      m.slowed = true;
      setTimeout(send, 1500);
    } else queueMicrotask(send);
    return stream;
  };
  return m;
}

async function boot(
  t: TestContext,
  models: MutableModels,
  pushes: { kind: string }[] = [],
  options: RuntimeOptions = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-slices-'));
  const runtime = await createRuntime(dir, {
    push: fake<NonNullable<RuntimeOptions['push']>>({
      sessionActive: () => true,
      send: async (_subscription, payload) => {
        pushes.push(JSON.parse(payload));
        return { statusCode: 201 };
      },
    }),
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    ...options,
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  runtime.push.subscribe(WORKSPACE_OWNER, 'session', {
    endpoint: 'https://fcm.googleapis.com/send/slices',
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
  const bot = runtime.createBot({ name: 'Slicer' });
  return { runtime, chat: await runtime.desks.ensure(bot.id, WORKSPACE_OWNER) };
}

function explicitOutcomeModel(
  outcome: JsonObject & { reason: string },
  {
    repeat = false,
    onFollowThrough = () => {},
  }: { repeat?: boolean; onFollowThrough?: () => void } = {},
) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const last = context.messages.at(-1)!;
    const hadOutcome = context.messages.some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    if (last.role === 'user' && hadOutcome) onFollowThrough();
    const tool =
      last.role === 'user' && (!hadOutcome || repeat)
        ? { name: 'run_outcome', arguments: outcome }
        : null;
    const text = last.role === 'toolResult' ? outcome.reason : 'The checked total is 42.';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      content: tool ? [{ type: 'toolCall', id: randomUUID(), ...tool }] : [{ type: 'text', text }],
      stopReason: tool ? 'toolUse' : 'stop',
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

const pendingTotal = {
  outcome: 'continue',
  reason: 'The total is not ready.',
  nextAction: 'Check the total.',
};

test(
  'automatic follow-through returns the result with one notification, or reports a stall rather than repeating the same work indefinitely',
  { timeout: 30_000 },
  async (t) => {
    const pushes: { kind: string }[] = [];
    const finished = await boot(t, explicitOutcomeModel(pendingTotal), pushes);
    await (
      await finished.runtime.submit(
        finished.chat.id,
        'Tell me the checked total.',
        randomUUID(),
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      )
    ).wait(ctx);
    await until(() => pushes.length > 0, 'the result notification');
    assert.ok(
      JSON.stringify((await finished.runtime.transcript(finished.chat.id)).entries).includes(
        'The checked total is 42.',
      ),
      'the continuation returns the total, not only a progress reply',
    );
    assert.deepEqual(
      pushes.map((push) => push.kind),
      ['result'],
    );

    const { runtime, chat } = await boot(t, explicitOutcomeModel(pendingTotal, { repeat: true }));
    await (
      await runtime.submit(chat.id, 'Tell me the checked total.', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    const notices = () =>
      runtime.store.db
        .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome'")
        .all(chat.id)
        .map((row) => JSON.parse(row.payloadJson as string).text);
    await until(() => notices().length, 'the stalled-work notice');
    assert.deepEqual(notices(), [
      'I stopped because three attempts ended with the same next step and no new evidence.',
    ]);
  },
);

test('a request that needs three slices finishes under one root with its labels, each slice has its own 50 calls', async (t) => {
  let marked: Awaited<ReturnType<typeof boot>> | null = null;
  const models = scripted({
    needs: 120,
    onCall: (n) => {
      if (n === 1) {
        const root = marked!.runtime.store.latestRun(marked!.chat.id)!.rootRunId;
        marked!.runtime.store.markLabels(root, {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: [{ kind: 'web', id: 'page', name: 'A page', at: Date.now() }],
        });
      }
    },
  });
  const pushes: { kind: string }[] = [];
  const { runtime, chat } = (marked = await boot(t, models, pushes));
  const first = await runtime.submit(chat.id, 'work through all of it', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await first.wait(ctx);
  await until(
    () =>
      runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId).length === 3 &&
      runtime.store.latestRun(chat.id)!.status === 'completed',
    'three slices',
  );

  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  const slices = runtime.store.slicesOf(root);
  assert.equal(new Set(slices.map((run) => run.rootRunId)).size, 1, 'one request, one root');
  assert.deepEqual(
    slices.map((run) => runtime.store.sliceToolCalls(run.id)),
    [50, 50, 20],
    'each slice has its own 50',
  );
  assert.deepEqual(
    slices.map((run) => run.status),
    ['completed', 'completed', 'completed'],
  );
  assert.deepEqual(
    slices.map((run) => runtime.store.sliceNumber(run.id)),
    [1, 2, 3],
    'slices are numbered within their root',
  );
  assert.equal(
    new Set(slices.map((run) => run.deadline)).size,
    3,
    'each slice has its own deadline',
  );
  assert.equal(
    runtime.store.readLabels(root)?.integrity,
    'untrusted',
    'the mark carried to every slice',
  );
  assert.equal(
    runtime.store.db.prepare('SELECT COUNT(*) AS n FROM run_tools WHERE rootRunId=?').get(root)!.n,
    120,
  );
  assert.equal(
    runtime.store.db.prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='error'").get()!.n,
    0,
    'a slice ending is not an error',
  );
  assert.deepEqual(
    runtime.policy.cards(chat.id),
    [],
    'no later slice asks the person whether to carry on',
  );
  await until(() => pushes.length >= 1, 'the push');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(
    pushes.map((p) => p.kind),
    ['result'],
    'one push for the request, none per slice',
  );
});

test('a slice that ends at its deadline while the model is still working carries on in the next, quietly', async (t) => {
  const { runtime, chat } = await boot(t, scripted({ needs: 1, slowFirst: true }));
  const begin = runtime.store.beginRun.bind(runtime.store);
  let first = true;
  runtime.store.beginRun = (...args: Parameters<typeof begin>) => {
    const run = begin(...args);
    if (!first) return run;
    first = false;
    runtime.store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() + 400, run.id);
    return runtime.store.run(run.chatId)!;
  };
  await runtime.submit(chat.id, 'take your time', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await until(
    () =>
      runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId).length === 2 &&
      runtime.store.latestRun(chat.id)!.status === 'completed',
    'the second slice',
  );
  const slices = runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId);
  assert.deepEqual(
    slices.map((run) => run.status),
    ['completed', 'completed'],
    'the slice that ran out of time did not fail',
  );
  assert.deepEqual(
    runtime.store.db.prepare("SELECT text FROM activity WHERE kind='error'").all(),
    [],
  );
});

test('privacy cancellation clears a pre-set deadline continuation without a Stop epoch change', async (t) => {
  const models = scripted({ needs: 1, slowFirst: true }),
    base = models.streamSimple;
  let runtime: Awaited<ReturnType<typeof boot>>['runtime'],
    changed = false;
  models.streamSimple = (model, context, options) => {
    if (!context.systemPrompt)
      options?.signal?.addEventListener(
        'abort',
        () => {
          if (changed) return;
          changed = true;
          const run = runtime.store.runningRuns()[0]!,
            botId = runtime.store.chat(run.chatId).botId;
          runtime.privacy.share({
            subject: 'bot',
            id: botId,
            person: 'account:partner',
            shared: true,
            actor: 'owner',
            actionId: randomUUID(),
          });
          runtime.privacy.share({
            subject: 'bot',
            id: botId,
            person: 'account:partner',
            shared: false,
            actor: 'owner',
            actionId: randomUUID(),
          });
        },
        { once: true },
      );
    return base(model, context, options);
  };
  const opened = await boot(t, models);
  runtime = opened.runtime;
  const chat = opened.chat,
    begin = runtime.store.beginRun.bind(runtime.store);
  let first = true;
  runtime.store.beginRun = (...args) => {
    const run = begin(...args);
    if (!first) return run;
    first = false;
    runtime.store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() + 400, run.id);
    return runtime.store.run(run.chatId)!;
  };
  await (
    await runtime.submit(chat.id, 'Choose the best option.', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  await until(() => changed && !runtime.store.run(chat.id), 'privacy cancellation');
  await wait(1500);
  assert.equal(
    runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId).length,
    1,
    'revoked scope cannot start the pre-set next slice',
  );
  assert.equal(runtime.store.latestRun(chat.id)!.status, 'cancelled');
});

test('a model call that begins after the slice deadline, before its timer fires, ends the slice and the request goes on', async (t) => {
  const models = scripted({
    needs: 3,
    onCall: (n) => {
      if (n === 1) {
        const end = Date.now() + 1100;
        while (Date.now() < end);
      }
    },
  });
  const { runtime, chat } = await boot(t, models);
  const begin = runtime.store.beginRun.bind(runtime.store);
  let first = true;
  runtime.store.beginRun = (...args: Parameters<typeof begin>) => {
    const run = begin(...args);
    if (!first) return run;
    first = false;
    runtime.store.db
      .prepare('UPDATE runs SET deadline=? WHERE id=?')
      .run(Date.now() + 1000, run.id);
    return runtime.store.run(run.chatId)!;
  };
  await runtime.submit(chat.id, 'take your time', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await until(
    () =>
      runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId).length === 2 &&
      runtime.store.latestRun(chat.id)!.status === 'completed',
    'the second slice',
  );
  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  assert.deepEqual(
    runtime.store.slicesOf(root).map((run) => run.status),
    ['completed', 'completed'],
    'the cut slice did not end expired',
  );
  assert.equal(
    runtime.store.db.prepare('SELECT COUNT(*) AS n FROM run_tools WHERE rootRunId=?').get(root)!.n,
    3,
    'each of the three calls was charged once, none repeated',
  );
  assert.deepEqual(
    runtime.store.db.prepare("SELECT text FROM activity WHERE kind='error'").all(),
    [],
  );
});

test('Stop in a later slice ends the request at once: nothing carries on after it', async (t) => {
  let boxed: Awaited<ReturnType<typeof boot>> | null = null,
    stopped = false;
  const models = scripted({
    needs: 1000,
    onCall: (_n, users) => {
      if (users === 2 && !stopped) {
        stopped = true;
        void boxed!.runtime.stop(boxed!.chat.id);
      }
    },
  });
  const { runtime, chat } = (boxed = await boot(t, models));
  await (
    await runtime.submit(chat.id, 'work for a long time', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  await until(() => stopped && !runtime.store.run(chat.id), 'Stop to settle');
  await wait(1000);
  const slices = runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId);
  assert.deepEqual(
    slices.map((run) => run.status),
    ['completed', 'cancelled'],
    'slice 2 was stopped and no slice 3 started',
  );
  assert.equal(runtime.store.run(chat.id), undefined);
});

test('a card the slice raised outlives the slice, so an answer after it can start the next one (D-689)', async (t) => {
  const { runtime, chat } = await boot(t, scripted({ needs: 0 }));
  const { policy } = runtime;
  const deadline = Date.now() + 600_000,
    until = deadline + 1_800_000;
  const raise = (requestKey: string, kind: string, cardDeadline: number) =>
    policy.request({
      chatId: chat.id,
      requestKey,
      payload: { kind, rootRunId: 'root-1', exact: requestKey },
      deadline: cardDeadline,
    });
  const unanswered = raise('unanswered', 'tool', deadline);
  const answered = raise('answered', 'tool', deadline);
  policy.db.prepare("UPDATE policy_cards SET status='approved' WHERE id=?").run(answered.id);
  const fill = raise('fill', 'secret_fill', deadline);
  const other = raise('other-slice', 'tool', deadline + 5);

  assert.equal(policy.carry(chat.id, deadline, until), 2);
  assert.equal(policy.card(unanswered.id)!.deadline, until);
  assert.equal(
    policy.card(answered.id)!.deadline,
    until,
    'a Run once answer the bot has not used yet carries on',
  );
  assert.equal(
    policy.card(fill.id)!.deadline,
    deadline,
    'a secret fill belongs to its slice (D-656)',
  );
  assert.equal(
    policy.card(other.id)!.deadline,
    deadline + 5,
    'a card of another slice is not touched',
  );
  assert.equal(
    policy.cards(chat.id).find((card) => card.id === unanswered.id)!.status,
    'pending',
    'the sweep does not call it timed out',
  );
});
