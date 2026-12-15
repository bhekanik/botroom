import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { parseSearchEventReceipt } from '../../contracts/generated/client.generated.mjs';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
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
      content: [{ type: 'text', text: 'The aubergine delivery is confirmed for Tuesday.' }],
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

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-search-'));
  const runtime = await createRuntime(dir, {
    models: models(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-search-access-')), 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (
    pathname: string,
    input: object | null,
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
  return { runtime, json, owner };
}

test('search events record what was opened and when, never the query text', async (t) => {
  const h = await household(t);
  assert.equal((await h.json('/api/v1/search?q=aubergine', null, h.owner)).status, 200);
  const session = randomUUID();
  const opened = await h.json('/api/v1/search/events', { session, event: 'opened' }, h.owner);
  assert.equal(opened.status, 200);
  assert.deepEqual(parseSearchEventReceipt(opened.body.data), { recorded: true });
  assert.equal(
    (
      await h.json(
        '/api/v1/search/events',
        { session, event: 'result_opened', kind: 'message' },
        h.owner,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await h.json(
        '/api/v1/search/events',
        { session, event: 'result_opened', kind: 'message' },
        h.owner,
      )
    ).status,
    200,
    'a repeat is ignored',
  );
  const events = h.runtime.store.db.prepare('SELECT * FROM search_events').all() as {
    event: string;
    kind: string | null;
    elapsedMs: number;
  }[];
  assert.deepEqual(
    events.map((e) => [e.event, e.kind]),
    [
      ['opened', null],
      ['result_opened', 'message'],
    ],
  );
  assert.ok(events[1]!.elapsedMs >= 0);
  assert.equal(JSON.stringify(events).includes('aubergine'), false, 'no query text is stored');
  assert.equal(
    (await h.json('/api/v1/search/events', { session, event: 'opened', q: 'aubergine' }, h.owner))
      .status,
    400,
  );
});
