import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

const deferred = () => {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const text = (
  message: { content?: string | readonly { type: string; text?: string }[] | null } | undefined,
) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');
const pngChunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
};
const validPng = () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = deflateSync(Buffer.from([0, 0x20, 0x80, 0xc0]));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};
async function fixture(
  t: TestContext,
  beforeAdmission?: RuntimeOptions['beforeAdmission'],
  modelId = 'gpt-4.1',
) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-steering-'));
  const entered = deferred(),
    release = deferred(),
    requests: Context[] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, request, options) => {
    const stream = createAssistantMessageEventStream(),
      first = requests.length === 0;
    requests.push(request);
    const finish = (aborted: boolean) => {
      const message: AssistantMessage & { stopReason: 'aborted' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'STEERING_OK' }],
        stopReason: aborted ? 'aborted' : 'stop',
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
      stream.push(
        aborted
          ? { type: 'error', reason: 'aborted', error: message }
          : { type: 'done', reason: 'stop', message },
      );
      stream.end(message);
    };
    if (first) {
      entered.resolve();
      void Promise.race([
        release.promise,
        new Promise((r) => options!.signal!.addEventListener('abort', r, { once: true })),
      ]).then(() => finish(options!.signal!.aborted));
    } else queueMicrotask(() => finish(false));
    return stream;
  };
  const options: RuntimeOptions = {
    models,
    modelChoices: [{ provider: 'openai', id: modelId, name: 'Scripted' }],
    recapGenerate: async () => 'Work.',
    beforeAdmission,
  };
  let runtime = await createRuntime(directory, options);
  t.after(async () => {
    release.resolve();
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot(
    { name: 'Worker', instructions: 'Read every message in order.' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Work', null, 'owner');
  const ask = (
    content: string,
    requestId: string = randomUUID(),
    account = 'owner',
    attachmentIds: string[] = [],
  ) =>
    runtime.submit(chat.id, content, requestId, null, {
      source: 'owner',
      words: 'person',
      account,
      attachmentIds,
    });
  const original = await ask('Main task');
  await entered.promise;
  return {
    get runtime() {
      return runtime;
    },
    chat,
    original,
    requests,
    release,
    ask,
    reopen: async () => {
      await runtime.close();
      runtime = await createRuntime(directory, options);
    },
  };
}

test(
  'two human steering inputs preserve order, original allowance and strict replay identity',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t),
      run = h.runtime.store.run(h.chat.id)!,
      id = randomUUID();
    const [first, duplicate, second] = await Promise.all([
      h.ask('First correction', id),
      h.ask('First correction', id),
      h.ask('Second correction'),
    ]);
    assert.equal(first.id, duplicate.id);
    assert.equal(first.steered, true);
    const rows = h.runtime.store.db
      .prepare('SELECT * FROM steering_receipts WHERE chatId=? ORDER BY id')
      .all(h.chat.id) as { runId: string; rootRunId: string; deadline: number; account: string }[];
    assert.equal(rows.length, 2);
    assert.ok(
      rows.every(
        (row) =>
          row.runId === run.id &&
          row.rootRunId === run.rootRunId &&
          row.deadline === run.deadline &&
          row.account === 'owner',
      ),
    );
    await assert.rejects(h.ask('Changed correction', id), /already accepting|replay changed/);
    await assert.rejects(h.ask('Foreign correction', randomUUID(), 'account:b'), /stopped|changed/);
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?')
          .get(h.chat.id) as { n: number }
      ).n,
      1,
    );
    h.release.resolve();
    assert.equal((await first.wait(ctx)).status, 'done');
    assert.equal((await second.wait(ctx)).status, 'done');
    const users = h.requests
      .at(-1)!
      .messages.filter((m) => m.role === 'user')
      .map(text)
      .join('\n');
    assert.ok(users.indexOf('Main task') < users.indexOf('First correction'));
    assert.ok(users.indexOf('First correction') < users.indexOf('Second correction'));
    const count = h.requests.length;
    assert.equal((await h.ask('First correction', id)).id, first.id);
    assert.equal(h.requests.length, count);
  },
);

test('Stop during steering admission refuses the late receipt', { timeout: 15000 }, async (t) => {
  const entered = deferred(),
    release = deferred();
  const h = await fixture(t, async ({ requestId }) => {
    if (requestId === 'late') {
      entered.resolve();
      await release.promise;
    }
  });
  const late = h.ask('Late correction', 'late');
  const rejected = assert.rejects(late, /stopped|changed/);
  await entered.promise;
  await h.runtime.stop(h.chat.id);
  release.resolve();
  await rejected;
  assert.equal(
    (
      h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM steering_receipts').get() as {
        n: number;
      }
    ).n,
    0,
  );
  assert.equal(h.requests.length, 1);
});

test(
  'Stop withdraws already accepted steering without another provider request',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    const queued = await h.ask('Queued correction');
    const run = h.runtime.store.run(h.chat.id)!;
    await h.runtime.stop(h.chat.id);
    assert.equal((await queued.wait(ctx)).status, 'unanswered');
    assert.equal(h.requests.length, 1);
    assert.equal(
      (
        h.runtime.store.db.prepare('SELECT status FROM runs WHERE id=?').get(run.id) as {
          status: string;
        }
      ).status,
      'cancelled',
    );
  },
);

test(
  'restart recovers the durable ordered inbox under the original run',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t),
      run = h.runtime.store.run(h.chat.id)!,
      id = randomUUID();
    const queued = await h.ask('Persisted correction', id);
    assert.equal(
      (
        h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM steering_receipts').get() as {
          n: number;
        }
      ).n,
      1,
    );
    await h.reopen();
    const replay = await h.ask('Persisted correction', id);
    assert.equal(replay.id, queued.id);
    assert.equal((await replay.wait(ctx)).status, 'done');
    assert.ok(
      h.requests
        .slice(1)
        .some((request) =>
          request.messages.some(
            (message) => message.role === 'user' && text(message).includes('Persisted correction'),
          ),
        ),
    );
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?')
          .get(h.chat.id) as { n: number }
      ).n,
      1,
    );
    const recovered = h.runtime.store.db
      .prepare('SELECT rootRunId,deadline FROM runs WHERE id=?')
      .get(run.id) as { rootRunId: string; deadline: number };
    assert.deepEqual({ ...recovered }, { rootRunId: run.rootRunId, deadline: run.deadline });
  },
);

test(
  'steering during asynchronous preparation prevents the stale provider request and hands forward in order',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    h.release.resolve();
    await h.original.wait(ctx);
    const entered = deferred(),
      release = deferred();
    const forRequest = h.runtime.recaps.forRequest.bind(h.runtime.recaps);
    h.runtime.recaps.forRequest = async (...args) => {
      entered.resolve();
      await release.promise;
      return forRequest(...args);
    };
    const original = await h.ask('Second main task');
    await entered.promise;
    const queued = await h.ask('Use the corrected request');
    const run = h.runtime.store.run(h.chat.id)!;
    assert.equal(h.requests.length, 1, 'preparation has not dispatched the stale request');
    release.resolve();
    assert.equal((await queued.wait(ctx)).status, 'done');
    assert.equal(h.requests.length, 2);
    const users = h.requests
      .at(-1)!
      .messages.filter((m) => m.role === 'user')
      .map(text)
      .join('\n');
    assert.ok(users.includes('Second main task') && users.includes('Use the corrected request'));
    assert.equal(
      (
        h.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?')
          .get(h.chat.id) as { n: number }
      ).n,
      2,
    );
    assert.equal(h.runtime.store.latestRun(h.chat.id)!.id, run.id);
    await original.wait(ctx);
  },
);

test(
  'attachments uploaded during an active run queue cleanly for the next model turn, preserve replay/ownership checks, and surface on the transcript',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    const run = h.runtime.store.run(h.chat.id)!;
    const png = await h.runtime.attachments.upload({
      chatId: h.chat.id,
      accountId: 'owner',
      id: randomUUID(),
      name: 'diagram.png',
      mime: 'image/png',
      bytes: validPng(),
    });
    const note = await h.runtime.attachments.upload({
      chatId: h.chat.id,
      accountId: 'owner',
      id: randomUUID(),
      name: 'notes.txt',
      mime: 'text/plain',
      bytes: Buffer.from('Follow-up context from file.'),
    });
    assert.equal(h.requests.length, 1);

    const requestId = randomUUID();
    const [queued, duplicate] = await Promise.all([
      h.ask('Look at these files next', requestId, 'owner', [png.id, note.id]),
      h.ask('Look at these files next', requestId, 'owner', [png.id, note.id]),
    ]);
    assert.equal(queued.id, duplicate.id);
    assert.equal(queued.steered, true);
    assert.equal(h.requests.length, 1);

    await assert.rejects(
      h.ask('Look at these files next', requestId, 'owner', [png.id]),
      /already accepting|replay changed/,
    );
    await assert.rejects(
      h.ask('Foreign file steer', randomUUID(), 'account:b', [png.id]),
      /stopped|changed/,
    );

    const receipt = h.runtime.store.db
      .prepare('SELECT fileIds FROM steering_receipts WHERE chatId=? AND requestId=?')
      .get(h.chat.id, requestId) as { fileIds: string } | undefined;
    assert.deepEqual(JSON.parse(receipt!.fileIds), [png.id, note.id]);
    assert.equal(h.runtime.attachments.row(h.chat.id, png.id).status, 'linked');
    assert.equal(h.runtime.attachments.row(h.chat.id, note.id).status, 'linked');
    assert.equal(h.runtime.store.requestLabels(run.rootRunId)?.integrity, 'untrusted');

    h.release.resolve();
    assert.equal((await queued.wait(ctx)).status, 'done');
    assert.ok(h.requests.length >= 2);
    const followUp = h.requests.at(-1)!.messages.findLast((message) => message.role === 'user');
    assert.ok(Array.isArray(followUp?.content));
    const parts = followUp!.content as Array<{
      type: string;
      text?: string;
      mimeType?: string;
      data?: string;
    }>;
    assert.ok(
      parts.some((part) => part.type === 'text' && part.text === 'Look at these files next'),
    );
    assert.ok(parts.some((part) => part.type === 'image' && part.mimeType === 'image/png'));
    assert.ok(
      parts.some(
        (part) => part.type === 'text' && part.text?.includes('Follow-up context from file.'),
      ),
    );

    const view = await h.runtime.transcript(h.chat.id);
    const steerEntry = view.entries.find((entry) => entry.kind === 'botroom.steer');
    assert.ok(steerEntry);
    const steerAttachments = (steerEntry!.data?.attachments ?? []) as {
      id: string;
      name: string;
    }[];
    assert.deepEqual(
      steerAttachments.map((file) => [file.id, file.name]),
      [
        [png.id, 'diagram.png'],
        [note.id, 'notes.txt'],
      ],
    );
    assert.equal(text(steerEntry!.model?.[0]), 'Look at these files next');
  },
);

test(
  'run completion race during attachment steering preserves ready attachments so the next send delivers them',
  { timeout: 15000 },
  async (t) => {
    const entered = deferred(),
      allow = deferred();
    const h = await fixture(t, async ({ requestId }) => {
      if (requestId === 'race-attach') {
        entered.resolve();
        await allow.promise;
      }
    });
    const note = await h.runtime.attachments.upload({
      chatId: h.chat.id,
      accountId: 'owner',
      id: randomUUID(),
      name: 'race.txt',
      mime: 'text/plain',
      bytes: Buffer.from('Race survives'),
    });
    const racing = h.ask('Handle this after', 'race-attach', 'owner', [note.id]);
    const rejected = assert.rejects(racing, /stopped|changed|no longer running/);
    await entered.promise;
    h.release.resolve();
    await h.original.wait(ctx);
    allow.resolve();
    await rejected;

    assert.equal(h.runtime.attachments.row(h.chat.id, note.id).status, 'ready');
    assert.equal(
      (
        h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM steering_receipts').get() as {
          n: number;
        }
      ).n,
      0,
    );

    const retry = await h.ask('Handle this after', randomUUID(), 'owner', [note.id]);
    assert.equal((await retry.wait(ctx)).status, 'done');
    assert.equal(h.runtime.attachments.row(h.chat.id, note.id).status, 'linked');
    const lastUsers = h.requests
      .at(-1)!
      .messages.filter((message) => message.role === 'user')
      .map(text)
      .join('\n');
    assert.ok(lastUsers.includes('Race survives'));
  },
);

test(
  'Stop withdraws a queued attachment follow-up without dispatching another provider request',
  { timeout: 15000 },
  async (t) => {
    const h = await fixture(t);
    const png = await h.runtime.attachments.upload({
      chatId: h.chat.id,
      accountId: 'owner',
      id: randomUUID(),
      name: 'stop.png',
      mime: 'image/png',
      bytes: validPng(),
    });
    const queued = await h.ask('Check this photo', randomUUID(), 'owner', [png.id]);
    await h.runtime.stop(h.chat.id);
    assert.equal((await queued.wait(ctx)).status, 'unanswered');
    assert.equal(h.requests.length, 1);
  },
);
