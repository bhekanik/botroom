import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Dream } from '../../server/memory/dream.ts';
import { DreamAll } from '../../server/memory/dream-all.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { viaV1 } from '../support/surface-client.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { EntryMessage } from '../../server/memory/index.ts';
import type { DreamRequest } from '../../server/memory/dream-records.ts';

type RunView = NonNullable<ReturnType<DreamAll['view']>>;

const tick = () => new Promise((r) => setImmediate(r));
async function until(check: () => unknown, label = 'condition') {
  for (let i = 0; i < 2000; i++) {
    if (check()) return;
    await tick();
  }
  assert.fail(`Timed out waiting for ${label}`);
}

function fixture(t: TestContext, generate: () => Promise<unknown>) {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-dream-all-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bots = ['A', 'B', 'C'].map((name) =>
    store.createBot({ name, instructions: 'Private', provider: 'fixture', model: 'fixture' }),
  );
  for (const bot of bots) store.addChat(`chat-${bot.name}`, bot.id, `Chat ${bot.name}`);
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  const calls: string[] = [];
  const entries = async () => ({
    items: [{ id: 1, model: [{ role: 'user', content: 'A stable fact.' }] as EntryMessage[] }],
  });
  const wrapped = async (args: DreamRequest<{ botId: string; chatId: string }>) => {
    calls.push(args.cost.chatId);
    return generate();
  };
  const dream = new Dream(store, knowledge, { entries, generate: wrapped });
  const all = new DreamAll(store, dream, { publish: () => {}, retryMs: 1 });
  t.after(async () => {
    await Promise.all([dream.close(), all.close()]);
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { knowledge, bots, calls, all };
}
const statuses = (view: RunView | null) =>
  view!.items.map((i) => `${i.status}${i.reason ? `:${i.reason}` : ''}`);

test('Stop ends the queue and the running bot even when its model ignores abort', async (t) => {
  let entered!: (value?: unknown) => void, release!: (value: unknown) => void;
  const started = new Promise((r) => {
    entered = r;
  });
  const f = fixture(t, () => {
    entered();
    return new Promise((r) => {
      release = r;
    });
  });
  const run = f.all.start({ requestId: 'stop' })!;
  await started;
  const stopped = f.all.stop(run.id);
  assert.equal(stopped!.status, 'stopped');
  assert.deepEqual(statuses(stopped), ['running', 'not_run:stopped', 'not_run:stopped']);
  const done = await f.all.wait(run.id);
  assert.deepEqual(statuses(done), ['stopped:stopped', 'not_run:stopped', 'not_run:stopped']);
  assert.equal(done!.status, 'stopped');
  release('{"notes":[{"title":"Late","body":"Late fact.","sources":[0]}],"reason":"Late."}');
  await tick();
  assert.equal(f.knowledge.search(f.bots[0]!.id).length, 0, 'a late answer gains no authority');
  assert.deepEqual(f.calls, ['chat-A'], 'queued bots never started');
});

test(
  'over HTTP: only an authenticated caller starts, joins and stops a run, and nightly needs a confirmed preview',
  { timeout: 60000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'botroom-dream-all-http-'));
    let release!: (value?: unknown) => void;
    const gate = new Promise((r) => {
      release = r;
    });
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model) => {
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'Noted.' }],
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
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
      dreamGenerate: async () => {
        await gate;
        return '{"notes":[],"reason":"ok"}';
      },
    });
    const server = createHttpServer(runtime, { token: 'all-fixture' });
    await new Promise<void>((r) =>
      server.listen({ port: 0, host: '127.0.0.1', signal: t.signal }, r),
    );
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await runtime.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const ctx = BACKGROUND_CONTEXT;
    const a = runtime.createBot({ name: 'A' }),
      b = runtime.createBot({ name: 'B' });
    const ca = await runtime.desks.ensure(a.id, 'owner'),
      cb = await runtime.desks.ensure(b.id, 'owner');
    await (
      await runtime.submit(ca.id, 'Alpha fact for dreaming.', 'fa', null, {
        source: 'owner',
        words: 'person',
      })
    ).wait(ctx);
    await (
      await runtime.submit(cb.id, 'Beta fact for dreaming.', 'fb', null, {
        source: 'owner',
        words: 'person',
      })
    ).wait(ctx);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = (path: string, data?: Record<string, unknown> | null, authenticated = true) =>
      viaV1(url, path, {
        method: data ? 'POST' : 'GET',
        headers: {
          ...(data ? { 'content-type': 'application/json' } : {}),
          ...(authenticated ? { authorization: 'Bearer all-fixture' } : {}),
        },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    assert.equal((await call('/api/v1/dream-all', { requestId: 'u' }, false)).status, 401);
    const response = await call('/api/v1/dream-all', { requestId: 'http-1' });
    assert.equal(response.status, 202);
    const run = (await response.json()).data;
    await until(() => runtime.dreamAll.view(run.id)?.items[0]?.status === 'running', 'A running');
    assert.equal(
      (await call('/api/v1/dream-all', { requestId: 'http-2' }).then((r) => r.json())).data.id,
      run.id,
      'second click joins',
    );
    const stopped = (await call(`/api/v1/dream-all/runs/${run.id}/stop`, {}).then((r) => r.json()))
      .data;
    assert.equal(stopped.status, 'stopped');
    release();
    const done = await runtime.dreamAll.wait(run.id);
    assert.deepEqual(
      done!.items.map((i) => i.status),
      ['stopped', 'not_run'],
    );
    runtime.store.setTimezone('Europe/London');
    const preview = (
      await call('/api/v1/dream-all/preview', { time: '02:15' }).then((r) => r.json())
    ).data;
    assert.equal(preview.bots.length, 2);
    assert.equal(
      (await call('/api/v1/dream-all/configure', { previewId: preview.id })).status,
      400,
      'a preview alone changes nothing',
    );
    assert.equal(
      (await call('/api/v1/dream-all/configure', { previewId: preview.id, confirmed: true }))
        .status,
      200,
    );
    const nightly = () =>
      [a, b].map((bot) => {
        const { enabled, spec } = runtime.dream.settings(bot.id);
        return { enabled, time: spec?.time, timezone: spec?.timezone };
      });
    assert.deepEqual(
      nightly(),
      [a, b].map(() => ({ enabled: true, time: '02:15', timezone: 'Europe/London' })),
    );
    assert.equal((await call('/api/state').then((r) => r.json())).dreamAll.nightly.time, '02:15');
    assert.equal(
      (await call('/api/v1/dream-all/configure', { enabled: false }).then((r) => r.json())).data
        .enabled,
      0,
    );
    assert.deepEqual(
      nightly().map((row) => row.enabled),
      [false, false],
    );
  },
);
