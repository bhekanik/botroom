import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { OpenRouter } from '../../server/models/openrouter.ts';
import { CustomProviders } from '../../server/models/custom-providers.ts';
import { meteredModels } from '../../server/models/metered-models.ts';
import { KEY_A } from './openrouter-fixture.ts';
import { MP3 } from './voice-fixture.ts';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Context } from '@earendil-works/pi-ai';
import type { ModelsSimpleStreamOptions } from '@earendil-works/pi-ai/models';
import type { PiModel } from '../../server/models/index.ts';

const SECRET = 's48-synthetic-secret-for-memory-only';
const INPUT: Context = {
  messages: [{ role: 'user', content: 'Synthetic S48 request', timestamp: 0 }],
};
const QUERY_KEY = 'tvly-dev-fixtureKey0123456789';
const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('S48 fixture barrier timed out')), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function receipt(value: unknown) {
  console.log(`S48 ${JSON.stringify(value)}`);
}

async function fixture(t: TestContext, { output = false, usage = false, status = 200 } = {}) {
  const accepted = deferred(),
    disconnected = deferred();
  const state: { calls: number; activeSockets: number; response: ServerResponse | null } = {
    calls: 0,
    activeSockets: 0,
    response: null,
  };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://fixture').pathname;
    if (path.endsWith('/models')) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 's48-model' }] }));
    }
    for await (const _ of req) {
    }
    state.calls++;
    state.activeSockets++;
    state.response = res;
    res.on('close', () => {
      state.activeSockets--;
      disconnected.resolve();
    });
    if (status !== 200) {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Synthetic provider unavailable' } }));
      accepted.resolve();
      return;
    }
    if (path.endsWith('/messages')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      if (output) {
        const event = (type: string, fields: object) =>
          `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`;
        res.write(
          event('message_start', {
            message: {
              id: 's48',
              type: 'message',
              role: 'assistant',
              model: 's48-model',
              content: [],
              usage: { input_tokens: 120, output_tokens: 0 },
            },
          }),
        );
        res.write(
          event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
        );
        res.write(
          event('content_block_delta', {
            index: 0,
            delta: { type: 'text_delta', text: 'Synthetic partial output' },
          }),
        );
      }
    } else if (path.endsWith('/chat/completions')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      const chunk = (delta: object) =>
        `data: ${JSON.stringify({ id: 's48', object: 'chat.completion.chunk', created: 1, model: 's48-model', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
      if (output) {
        res.write(chunk({ role: 'assistant', content: 'Synthetic partial output' }));
        if (usage)
          res.write(
            `data: ${JSON.stringify({ id: 's48', choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } })}\n\n`,
          );
      }
    } else if (output) {
      res.writeHead(200, {
        'content-type': path === '/search' ? 'application/json' : 'audio/mpeg',
      });
      res.write(path === '/search' ? '{"results":[' : MP3.subarray(0, 2));
    }
    accepted.resolve();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    accepted,
    disconnected,
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

function storage(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const keys = new ProviderKeys(db, SECRET),
    costs = new Costs(db);
  const budgets = new CostBudgets(db, { costs, periodStart: () => 0 });
  return {
    db,
    keys,
    costs,
    budgets,
    rows: () =>
      db.prepare('SELECT source, quantity, amountMicros, pricing FROM cost_events').all() as {
        source: string;
        quantity: number;
        amountMicros: number;
        pricing: string;
      }[],
  };
}

type FixtureOptions = { output?: boolean; usage?: boolean; status?: number; account?: string };

async function modelClient(t: TestContext, adapter: string, options: FixtureOptions = {}) {
  const f = await fixture(t, options);
  const s = storage(t),
    models = createModels();
  models.setProvider(openrouterProvider());
  const openrouter = new OpenRouter({
    ...s,
    catalog: () => models.getModels('openrouter'),
    fetch: () => {
      throw new Error('Unexpected catalog fetch');
    },
  });
  let model: PiModel | undefined, custom: CustomProviders | undefined;
  const paid = adapter.startsWith('openrouter');
  if (paid) {
    s.keys.set('owner', 'openrouter', KEY_A);
    const selected =
      adapter === 'openrouter'
        ? models.getModel('openrouter', 'openai/gpt-6-luna')
        : models.getModels('openrouter').find((model) => model.api === 'anthropic-messages');
    model = {
      ...selected!,
      baseUrl: `${f.url}/v1`,
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    };
    assert.equal(model.api, adapter === 'openrouter' ? 'openai-completions' : 'anthropic-messages');
  } else {
    custom = new CustomProviders(s);
    t.after(() => custom!.close());
    const provider = await custom.create('owner', {
      name: 'S48 fixture',
      baseUrl: `${f.url}/v1`,
      key: 's48-synthetic-provider-key',
    });
    model = custom.piModel(provider.id, 's48-model', 'owner');
  }
  assert.ok(model);
  const metered = meteredModels(models, {
    ...s,
    openrouter,
    custom,
    requestOf: () => ({
      account: options.account ?? 'owner',
      botId: 's48-bot',
      chatId: 's48-chat',
      runId: 's48-run',
    }),
  });
  metered.bindSession('s48-session', 's48-chat');
  return { f, s, models, model: model!, openrouter, metered };
}

async function modelCase(t: TestContext, adapter: string, phase: string, usage = false) {
  const { f, s, models, model, openrouter, metered } = await modelClient(t, adapter, {
    output: phase === 'output',
    usage,
  });
  const paid = adapter.startsWith('openrouter');
  const controller = new AbortController();
  if (phase === 'before-dispatch') controller.abort();
  const admitted = deferred(),
    resume = deferred();
  const options: ModelsSimpleStreamOptions = {
    sessionId: 's48-session',
    signal: controller.signal,
  };
  if (phase === 'admitted')
    options.transformHeaders = async (headers) => {
      admitted.resolve();
      await resume.promise;
      return headers;
    };
  const stream = metered.streamSimple(model, INPUT, options);
  const events: string[] = [];
  const delta = deferred(),
    secondDelta = deferred();
  const consuming = (async () => {
    for await (const event of stream) {
      events.push(event.type);
      if (event.type === 'text_delta') {
        delta.resolve();
        if (events.filter((type) => type === 'text_delta').length === 2) secondDelta.resolve();
      }
    }
  })();
  let heldBefore = 0;
  const dispatched = !['before-dispatch', 'admitted'].includes(phase);
  if (phase === 'admitted') {
    await bounded(admitted.promise);
    heldBefore = openrouter.reservedMicros('owner');
    assert.ok(heldBefore > 0);
    assert.equal(f.state.calls, 0);
    controller.abort();
    resume.resolve();
  }
  if (dispatched) {
    await bounded(f.accepted.promise);
    if (phase === 'output') await bounded(delta.promise);
    if (usage) {
      f.state.response!.write(
        `data: ${JSON.stringify({ id: 's48', choices: [{ index: 0, delta: { content: ' usage observed' }, finish_reason: null }] })}\n\n`,
      );
      await bounded(secondDelta.promise);
    }
    assert.equal(f.state.activeSockets, 1);
    heldBefore = openrouter.reservedMicros('owner');
    if (paid) assert.ok(heldBefore > 0);
    controller.abort();
  }
  const message = await bounded(stream.result());
  await bounded(consuming);
  if (dispatched) await bounded(f.disconnected.promise);
  await tick();
  assert.equal(f.state.calls, dispatched ? 1 : 0);
  assert.equal(f.state.activeSockets, 0);
  assert.equal(message.stopReason, phase === 'before-dispatch' ? 'error' : 'aborted');
  const observation = {
    adapter,
    phase,
    usageFrame: usage,
    dispatches: f.state.calls,
    terminal: message.stopReason,
    deltas: events.filter((type) => type === 'text_delta').length,
    tokens: message.usage?.totalTokens,
    activeSockets: f.state.activeSockets,
    heldBefore,
    reservedMicros: openrouter.reservedMicros('owner'),
    rows: s.rows(),
  };
  receipt(observation);
  if (paid && dispatched) {
    assert.ok(
      openrouter.reservedMicros('owner') > 0,
      'accepted request without usage must retain its unknown hold',
    );
  }
  if (usage) assert.equal(message.usage.totalTokens, 150);
  return { f, s, openrouter, model, models, metered, stream, observation };
}

export {
  fixture,
  storage,
  modelClient,
  modelCase,
  bounded,
  deferred,
  tick,
  receipt,
  SECRET,
  QUERY_KEY,
  INPUT,
};
