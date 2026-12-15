import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Context } from '@earendil-works/pi-ai';
import {
  createSubscriptionRuntime,
  subscriptionModels,
} from '../../server/models/subscriptions.ts';
import { bounded, deferred, receipt } from '../../test/support/paid-spend-fixture.ts';

type Deferred = { promise: Promise<unknown>; resolve: () => void };

const input: Context = {
  messages: [{ role: 'user', content: 'Synthetic subscription cancellation', timestamp: 0 }],
};
const token = [
  'synthetic',
  Buffer.from(
    JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: 's48-synthetic-account' },
    }),
  ).toString('base64url'),
  'synthetic',
].join('.');

async function subscription(t: TestContext, provider: string, phase: string) {
  const accepted = deferred() as unknown as Deferred,
    disconnected = deferred() as unknown as Deferred,
    delta = deferred() as unknown as Deferred;
  const state = { dispatches: 0, activeSockets: 0, outputDeltas: 0, credentialReads: 0 };
  const server = createServer(async (request, response) => {
    for await (const _ of request) {
    }
    state.dispatches++;
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    state.activeSockets++;
    response.on('close', () => {
      state.activeSockets--;
      disconnected.resolve();
    });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
    if (phase === 'output') {
      for (const event of [
        { type: 'response.created', response: { id: 's48' } },
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { type: 'message', id: 's48-message', role: 'assistant', content: [] },
        },
        {
          type: 'response.output_text.delta',
          output_index: 0,
          content_index: 0,
          item_id: 's48-message',
          delta: 'Synthetic partial reply',
        },
      ])
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    accepted.resolve();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const models = await createSubscriptionRuntime({
    modelsPath: null,
    credentials: {
      list: async () => [{ providerId: provider, type: 'oauth' }],
      read: async (id) => {
        state.credentialReads++;
        return id === provider
          ? {
              type: 'oauth',
              access: token,
              refresh: 'synthetic-refresh',
              expires: Date.now() + 3_600_000,
            }
          : undefined;
      },
      modify: async () => {
        throw new Error('The fixture must not refresh or write credentials.');
      },
      delete: async () => {
        throw new Error('The fixture must not remove credentials.');
      },
    },
  });
  assert.equal(models.isUsingSubscription(provider), true);
  const actual = models
    .getModels(provider)
    .find(
      (model) =>
        model.api === (provider === 'openai' ? 'openai-responses' : 'openai-codex-responses'),
    );
  assert.ok(actual);
  const model = { ...actual, baseUrl: origin };
  const guarded = subscriptionModels(models),
    controller = new AbortController();
  if (phase === 'before-dispatch') controller.abort();
  const stream = guarded.streamSimple(model, input, {
    signal: controller.signal,
    transport: 'sse',
    fetch: (url, options) => {
      assert.equal(
        new URL(url as string).origin,
        origin,
        'Only this synthetic loopback provider can receive the token.',
      );
      return fetch(url, options);
    },
  });
  const reading = (async () => {
    for await (const event of stream)
      if (event.type === 'text_delta') {
        state.outputDeltas++;
        delta.resolve();
      }
  })();
  if (phase !== 'before-dispatch') {
    await bounded(accepted.promise);
    if (phase === 'output') await bounded(delta.promise);
    controller.abort();
  }
  const result = await bounded(stream.result());
  await bounded(reading);
  if (phase !== 'before-dispatch') await bounded(disconnected.promise);
  assert.equal(state.dispatches, phase === 'before-dispatch' ? 0 : 1);
  assert.equal(state.activeSockets, 0);
  assert.ok(['error', 'aborted'].includes(result.stopReason));
  assert.equal(result.usage.totalTokens, 0, 'No final provider usage frame was observed.');
  if (phase === 'output') assert.equal(state.outputDeltas, 1);
  receipt({
    adapter: provider,
    api: model.api,
    phase,
    ...state,
    stopReason: result.stopReason,
    reportedTokens: result.usage.totalTokens,
    pricing: 'included_in_subscription',
    vendorOutcome: 'unobserved',
  });
}

for (const provider of ['openai', 'openai-codex']) {
  for (const phase of ['before-dispatch', 'accepted', 'output']) {
    test(
      `${provider}: real subscription auth and Pi transport cancellation ${phase}`,
      { timeout: 15_000 },
      (t) => subscription(t, provider, phase),
    );
  }
}
