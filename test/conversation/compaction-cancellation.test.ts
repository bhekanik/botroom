import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createStop, type StopDeps } from '../../server/conversation/turn/stop.ts';
import { bounded, deferred } from '../support/paid-spend-fixture.ts';
import { fake } from '../support/fake.ts';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Runtime } from '../../server/runtime/compose.ts';

test(
  'Stop closes an in-flight compaction provider request and preserves the conversation without recording its abandoned summary',
  { timeout: 20_000 },
  async (t) => {
    const accepted = deferred(),
      disconnected = deferred();
    let summaryResponse: ServerResponse | undefined,
      summaries = 0;
    const server = createServer(async (request, response) => {
      if (request.url!.endsWith('/models')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        return response.end(JSON.stringify({ data: [{ id: 's48-model' }] }));
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const summary = JSON.stringify(body.messages).includes('context summarization assistant');
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.flushHeaders();
      const frame = (delta: object, finish_reason: string | null = null) =>
        `data: ${JSON.stringify({ id: 's48', object: 'chat.completion.chunk', created: 1, model: 's48-model', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.write(
        frame({ role: 'assistant', content: summary ? 'A partial summary' : 'Seed reply.' }),
      );
      if (summary) {
        summaries++;
        summaryResponse = response;
        response.on('close', disconnected.resolve);
        return accepted.resolve();
      }
      response.end(frame({}, 'stop') + 'data: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const directory = await mkdtemp(join(tmpdir(), 'botroom-compaction-cancel-'));
    let runtime: Runtime | undefined;
    t.after(async () => {
      server.closeAllConnections();
      await runtime?.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    });
    const models = createModels();
    models.setProvider(openaiProvider());
    runtime = await createRuntime(directory, {
      models,
      keySecret: 'synthetic-compaction-test-secret-0123456789',
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Unused subscription' }],
      compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
    });
    const provider = await runtime.customProviders.create('owner', {
      name: 'Compaction fixture',
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      key: 'synthetic-compaction-key',
    });
    const bot = runtime.createBot({
      name: 'Compaction test',
      provider: provider.id,
      model: 's48-model',
    });
    const chat = await runtime.createChat(bot.id);
    await (
      await runtime.submit(chat.id, 'Keep this original request.', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(context);
    const before = (await runtime.transcript(chat.id)).entries.map((entry) => entry.id);
    const compacting = runtime.compactNow(chat.id).catch((error) => error);
    await bounded(accepted.promise);
    t.diagnostic(
      'The real provider accepted one compaction request and sent partial summary output.',
    );
    const stopping = runtime.stop(chat.id);
    try {
      await bounded(disconnected.promise);
      await bounded(stopping);
      await bounded(compacting);
      assert.equal(summaries, 1, 'Stop starts no corrective summary request.');
      assert.equal(runtime.compactions.latestRecorded(chat.id), null);
      assert.equal(runtime.compactions.pending(chat.id), false);
      assert.deepEqual(
        (await runtime.transcript(chat.id)).entries.map((entry) => entry.id),
        before,
      );
    } finally {
      summaryResponse?.destroy();
      await Promise.allSettled([stopping, compacting]);
    }
  },
);

test('isBusy ignores queued passive compaction writes so new messages are admitted after Stop', async () => {
  const stop = createStop(
    fake<StopDeps>({
      inspectHarness: async () => ({
        tasks: [],
        submissions: [
          { conversationId: 'chat-1', type: 'write' },
          { conversationId: 'chat-2', type: 'input' },
        ],
      }),
    }),
  );
  assert.equal(await stop.isBusy('chat-1'), false);
  assert.equal(await stop.isBusy('chat-2'), true);
});
