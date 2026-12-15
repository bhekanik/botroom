import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

function scripted() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Got it.' }],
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
  return models;
}

const cleanups: (() => Promise<void>)[] = [];
let shared: Promise<{ runtime: Runtime; server: Server }> | undefined;
const lab = () =>
  (shared ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tw-'));
    const runtime = await createRuntime(dir, {
      models: scripted(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    const access = fake<Access>({
      identity: async (headers) => ({
        accountId: (headers as Record<string, string>)['x-test-account']!,
        context: 'ctx',
        owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
      }),
    });
    const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanups.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    return { runtime, server };
  })());
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

async function longChat(turns: number) {
  const { runtime, server } = await lab();
  const bot = runtime.createBot(
    { name: `Bot ${randomUUID().slice(0, 6)}`, instructions: 'x' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Long', null, 'owner');
  for (let i = 0; i < turns; i++)
    await (
      await runtime.submit(chat.id, `question ${i}`, randomUUID(), null, {
        source: 'owner',
        words: 'person',
      })
    ).wait(ctx);
  const get = async (path: string, who = 'bk') => {
    const response = await viaV1(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      path,
      { headers: { 'x-test-account': who } },
    );
    const body = await response.json();
    return { status: response.status, body: response.ok && body.data ? body.data : body };
  };
  return { runtime, chat, bot, get };
}

test(
  'a chat this account can’t see answers transcript.read exactly as it answers a chat that doesn’t exist, and no entry reaches it',
  { timeout: 30000 },
  async () => {
    const { chat, get, runtime } = await longChat(3);
    const marker = (await get(`/api/v1/chats/${chat.id}/transcript`)).body.entries.find(
      (e: { model: { role: string }[] }) =>
        e.model.some((m: { role: string }) => m.role === 'user'),
    ).model[0].content;
    assert.match(String(marker), /question/);
    const missing = await get('/api/v1/chats/nope/transcript', 'b-account');
    assert.notEqual(missing.status, 200);
    for (const path of [
      `/api/v1/chats/${chat.id}/transcript`,
      `/api/v1/chats/${chat.id}/transcript?before=1`,
      `/api/v1/chats/${chat.id}/transcript?after=1`,
      `/api/v1/chats/${chat.id}/transcript?around=x`,
      `/api/v1/chats/${chat.id}/transcript?entry=1`,
    ]) {
      const response = await get(path, 'b-account');
      assert.deepEqual(
        [response.status, response.body.error.code, response.body.error.message],
        [missing.status, missing.body.error.code, missing.body.error.message],
        path,
      );
      assert.doesNotMatch(JSON.stringify(response.body), /question/);
    }
  },
);
