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
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';

import type { SubmitOptions } from '../../server/conversation/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

const deferred = () => {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
async function fixture(
  t: TestContext,
  { hold = null }: { hold?: RuntimeOptions['beforeAdmission'] | null } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-admission-'));
  const requests: Context[] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, request) => {
    const stream = createAssistantMessageEventStream();
    requests.push(request);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'ADMISSION_OK' }],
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
    queueMicrotask(() => {
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  const options: RuntimeOptions = {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    recapGenerate: async () => 'Work.',
    beforeAdmission: async (...args) => {
      await hold?.(...args);
    },
  };
  const runtime = await createRuntime(directory, options);
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Worker', instructions: 'Answer.' }, 'owner');
  const chat = await runtime.createChat(bot.id, 'Work', null, 'owner');
  const ask = (
    content: string,
    requestId: string = randomUUID(),
    extra: Partial<SubmitOptions> = {},
  ) =>
    runtime.submit(chat.id, content, requestId, null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
      ...extra,
    });
  const runs = () =>
    runtime.store.db
      .prepare('SELECT id,status FROM runs WHERE chatId=? ORDER BY rowid')
      .all(chat.id) as { id: string; status: string }[];
  return { runtime, chat, requests, ask, runs };
}

test(
  'a request that repeats while it is being accepted joins the first; a different one is refused or waits its turn',
  { timeout: 15000 },
  async (t) => {
    const entered = deferred(),
      release = deferred();
    const h = await fixture(t, {
      hold: async () => {
        entered.resolve();
        await release.promise;
      },
    });
    const first = h.ask('Same words', 'req-1');
    await entered.promise;
    const again = h.ask('Same words', 'req-1');
    await assert.rejects(h.ask('Other words', 'req-1'), /already accepting/);
    await assert.rejects(
      h.ask('Same words', 'req-2', { words: 'token', tokenName: 'phone' }),
      /already accepting/,
    );
    await assert.rejects(
      h.ask('Same words', 'req-3', { attachmentIds: ['a'] }),
      /already accepting/,
    );
    const second = h.ask('Second words', 'req-2');
    release.resolve();
    const [a, b] = await Promise.all([first, again]);
    assert.equal(a.id, b.id);
    const steered = await second;
    assert.equal(steered.steered, true);
    await steered.wait(ctx);
    assert.equal(h.runs().length, 1);
  },
);

test(
  'Stop while a request is being accepted refuses it and everything waiting on it, and frees the chat',
  { timeout: 15000 },
  async (t) => {
    const entered = deferred(),
      release = deferred();
    let held = true;
    const h = await fixture(t, {
      hold: async () => {
        if (!held) return;
        entered.resolve();
        await release.promise;
      },
    });
    const first = h.ask('First', 'req-1');
    const firstSettled = first.then(
      () => 'sent',
      (error) => error.message,
    );
    await entered.promise;
    const waiting = h.ask('Waiting', 'req-2');
    const waitingSettled = waiting.then(
      () => 'sent',
      (error) => error.message,
    );
    await h.runtime.stop(h.chat.id);
    held = false;
    release.resolve();
    assert.match(await firstSettled, /cancelled by Stop/);
    assert.match(await waitingSettled, /cancelled by Stop/);
    assert.deepEqual(h.runs(), []);
    assert.equal(h.requests.length, 0);
    const next = await h.ask('After Stop', 'req-3');
    assert.equal((await next.wait(ctx)).status, 'done');
    assert.equal(h.runs().length, 1);
  },
);

test(
  'Stop after the run exists but before it is submitted cancels the run',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    const revoke = h.runtime.policy.conversationalRevoke.bind(h.runtime.policy);
    h.runtime.policy.conversationalRevoke = (...args) => {
      void h.runtime.stop(h.chat.id);
      return revoke(...args);
    };
    await assert.rejects(h.ask('Doomed'), /cancelled by Stop/);
    assert.deepEqual(
      h.runs().map((run) => run.status),
      ['cancelled'],
    );
  },
);

test(
  'a Stop that lands while the next slice renews its computer lease cannot revive the request',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    const sent = await h.ask('Start the task', 'req-1');
    await sent.wait(ctx);
    const parent = h.runtime.store.latestRun(h.chat.id);
    const entered = deferred(),
      release = deferred();
    h.runtime.cloud.renewTask = async () => {
      entered.resolve();
      await release.promise;
    };
    const before = h.requests.length;
    const slice = h.runtime.submit(h.chat.id, 'Continue the task', 'slice-1', parent, {
      source: 'internal',
      account: 'owner',
    });
    const settled = slice.then(
      () => 'sent',
      (error) => error.message,
    );
    await entered.promise;
    await h.runtime.stop(h.chat.id);
    release.resolve();
    assert.match(await settled, /cancelled by Stop/);
    assert.equal(h.requests.length, before, 'no provider request left after Stop');
    assert.equal(h.runs().at(-1)!.status, 'cancelled');
  },
);
