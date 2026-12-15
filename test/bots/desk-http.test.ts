import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Done.' }],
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
  return m;
}

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-desk-'));
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-desk-access-')), 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (
    pathname: string,
    input: unknown,
    cookie = '',
    headers: Record<string, string> = {},
  ) =>
    viaV1(url, pathname, {
      method: input ? 'POST' : 'GET',
      headers: {
        ...(input ? { 'content-type': 'application/json', origin } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
  const json = async (...args: Parameters<typeof request>) => {
    const response = await request(...args);
    return { status: response.status, body: await response.json() };
  };
  const owner = cookies(
    await request('/api/access/register', { name: 'Alex', password }, '', {
      'tailscale-user-login': ownerLogin,
    }),
  );
  const settle = async (predicate: () => boolean | Promise<boolean>, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('never settled');
  };
  return { runtime, json, owner, settle, dir, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
const household = async () => (shared ??= build());

test('five parallel opens make one conversation in both databases, and a failed row insert leaves no orphan in Pi', async (t) => {
  const h = await household();
  const pi = new DatabaseSync(join(h.dir, 'pi.sqlite'), { readOnly: true });
  t.after(() => pi.close());
  const piCount = () =>
    (pi.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }).n;
  const bot = (await h.json('/api/v1/bots', { name: 'Racer', instructions: 'Race.' }, h.owner)).body
    .data;
  const before = piCount();
  const opens = await Promise.all(
    Array.from({ length: 5 }, () => h.json('/api/v1/desks', { botId: bot.id }, h.owner)),
  );
  assert.deepEqual([...new Set(opens.map((r) => r.status))], [201]);
  assert.equal(
    new Set(opens.map((r) => r.body.data.chatId)).size,
    1,
    'every open returns the same conversation',
  );
  assert.equal(
    h.runtime.store.chats().filter((c) => c.botId === bot.id).length,
    1,
    'one chats row',
  );
  assert.equal(piCount() - before, 1, 'one Pi conversation');

  const other = (
    await h.json('/api/v1/bots', { name: 'Flaky', instructions: 'Fail once.' }, h.owner)
  ).body.data;
  const settled = piCount();
  const real = h.runtime.store.addChat.bind(h.runtime.store);
  h.runtime.store.addChat = () => {
    throw new Error('forced insert failure');
  };
  const failed = await h.json('/api/v1/desks', { botId: other.id }, h.owner);
  h.runtime.store.addChat = real;
  assert.equal(failed.status >= 400, true);
  assert.equal(piCount(), settled, 'no orphan Pi conversation');
  assert.equal(h.runtime.store.chats().filter((c) => c.botId === other.id).length, 0);
  assert.equal(
    (await h.json('/api/v1/desks', { botId: other.id }, h.owner)).status,
    201,
    'a retry opens it',
  );
  assert.equal(piCount() - settled, 1);
});
