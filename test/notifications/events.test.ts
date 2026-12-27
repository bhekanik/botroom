import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { EventBus } from '../../server/notifications/events.ts';
import { LiveUpdates } from '../../server/notifications/live.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { untimed } from '../fixtures/untimed.ts';
import { fake } from '../support/fake.ts';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { HttpRuntime } from '../../server/entry/index.ts';
import type { BusEvent, EventType } from '../../server/notifications/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

type FrameData = {
  cursor: string;
  resources: { botId?: string; chatId?: string };
  data: { activity: { state: string; chatId: string; needsYou: number } };
};
type Frame = { id?: string; event?: string; retry?: number; data: FrameData };
type Waiter = {
  match: (frame: Frame) => boolean;
  resolve: (frame: Frame) => void;
  timer?: NodeJS.Timeout;
};

function openStream(url: string, headers: Record<string, string> = {}) {
  const frames: Frame[] = [],
    comments: string[] = [],
    waiters: Waiter[] = [];
  let buffer = '',
    response: IncomingMessage | undefined,
    closed = false,
    req: ClientRequest;
  const check = () => {
    for (const w of [...waiters]) {
      const hit = frames.find(w.match);
      if (hit) {
        waiters.splice(waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(hit);
      }
    }
  };
  const ready = new Promise<IncomingMessage>((resolve, reject) => {
    req = request(url, { headers: { accept: 'text/event-stream', ...headers } }, (res) => {
      response = res;
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const frame: Record<string, string> = {};
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) comments.push(line);
            else {
              const at = line.indexOf(': ');
              frame[line.slice(0, at)] = line.slice(at + 2);
            }
          }
          if (frame.event)
            frames.push({ id: frame.id, event: frame.event, data: JSON.parse(frame.data!) });
          else if (frame.retry) frames.push({ retry: Number(frame.retry) } as Frame);
        }
        check();
      });
      res.on('close', () => {
        closed = true;
      });
      resolve(res);
    });
    req.on('error', reject);
    req.end();
  });
  const stream = {
    frames,
    comments,
    ready,
    get response() {
      return response;
    },
    get closed() {
      return closed;
    },
    close: () => req.destroy(),
    next(match: (frame: Frame) => boolean, ms = 3000): Promise<Frame> {
      const hit = frames.find(match);
      if (hit) return Promise.resolve(hit);
      return new Promise<Frame>((resolve, reject) => {
        const w: Waiter = { match, resolve };
        if (ms !== Infinity)
          w.timer = setTimeout(() => {
            waiters.splice(waiters.indexOf(w), 1);
            reject(new Error(`No matching event within ${ms} ms; saw ${JSON.stringify(frames)}`));
          }, ms);
        waiters.push(w);
      });
    },
  };
  return stream;
}

test('the bus replays an event published before subscribe, in order, and resets stale, foreign or unparseable ids', () => {
  let clock = 1_000;
  const bus = new EventBus({ capacity: 3, now: () => clock });
  const first = bus.publish('chat.updated', { chatId: 'c1', botId: 'b' });
  const second = bus.publish('chat.updated', { chatId: 'c2', botId: 'b' });
  const seen: number[] = [];
  const off = bus.subscribe(
    String(first.id - 1),
    () => true,
    (event) => seen.push(event.id),
  );
  assert.deepEqual(
    seen,
    [first.id, second.id],
    'published before subscribe, delivered through replay',
  );
  const third = bus.publish('workers.changed', {});
  assert.deepEqual(seen, [first.id, second.id, third.id]);
  off();

  bus.publish('workers.changed', {});
  bus.publish('workers.changed', {});
  for (const stale of [
    String(first.id),
    String(first.id - 1),
    'not-a-number',
    '1e3',
    '-1',
    String(bus.lastId + 1),
    '99999999999999999',
  ]) {
    const got: BusEvent[] = [];
    bus.subscribe(
      stale,
      () => true,
      (event) => got.push(event),
    )();
    assert.deepEqual(
      got.map((e) => e.type),
      ['reset'],
      stale,
    );
  }
  const previous = bus.lastId;
  clock += 1;
  const restarted = new EventBus({ now: () => clock });
  const got: string[] = [];
  restarted.subscribe(
    String(previous),
    () => true,
    (event) => got.push(event.type),
  )();
  assert.deepEqual(got, ['reset']);
  const live: string[] = [];
  const off2 = bus.subscribe(
    undefined,
    () => true,
    (e) => live.push(e.type),
  );
  bus.publish('workers.changed', {});
  off2();
  assert.deepEqual(live, ['workers.changed']);
  assert.throws(() => bus.publish('bodies.leaked' as EventType, {}), /Unknown event type/);
});

test('the bus counts only client subscribers, so an internal listener does not keep the live poll running', () => {
  const bus = new EventBus();
  const offInternal = bus.subscribe(
    undefined,
    () => true,
    () => {},
    { internal: true },
  );
  assert.equal(bus.subscribers, 1);
  assert.equal(bus.clients, 0);
  const offClient = bus.subscribe(
    undefined,
    () => true,
    () => {},
  );
  assert.equal(bus.clients, 1);
  offInternal();
  offInternal();
  assert.equal(bus.clients, 1);
  offClient();
  assert.equal(bus.clients, 0);
  assert.equal(bus.subscribers, 0);
});

async function fixture(t: TestContext, { runtime: provided }: { runtime?: Runtime } = {}) {
  const bus = provided?.events || new EventBus();
  const live =
    provided?.live ||
    new LiveUpdates(bus, () => {
      throw new Error('not started');
    });
  const runtime =
    provided ||
    fake<HttpRuntime>({
      events: bus,
      live,
      attention: { read: () => ({ saved: true }) },
      snapshot: async () => ({}),
    });
  const token = 'events-token';
  const server = createHttpServer(runtime, { token });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const streams: ReturnType<typeof openStream>[] = [];
  t.after(async () => {
    for (const s of streams) s.close?.();
    if (!provided) live.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const open = (headers = auth) => {
    const s = openStream(url + '/api/v1/events', headers);
    streams.push(s);
    return s;
  };
  const post = (path: string, body: unknown, headers = auth) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  return { bus, live, runtime, url, open, post, auth, server };
}

function gatedModels(gate: Promise<unknown>) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    context = { ...context, messages: untimed(context.messages) };
    const user = JSON.stringify(context.messages.filter((m) => m.role === 'user'));
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: `SENTINEL_REPLY_BODY echo ${user.length}` }],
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
    void gate.then(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

test(
  'an authenticated stream sees bot.activity when a run starts and ends, and no event carries a body or secret',
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-events-runtime-'));
    let reply!: (value?: unknown) => void;
    const replied = new Promise((resolve) => {
      reply = resolve;
    });
    const runtime = await createRuntime(dir, {
      models: gatedModels(replied),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    });
    t.after(async () => {
      reply();
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({
      name: 'Live',
      instructions: 'Help with SENTINEL_INSTRUCTIONS',
    });
    const chat = await runtime.createChat(bot.id);
    const { open, post, url, auth } = await fixture(t, { runtime });
    const state = (
      await (await fetch(`${url}/api/v1/workspace?chat=${chat.id}`, { headers: auth })).json()
    ).data;
    const mine = state.bots.find((b: { id: string }) => b.id === bot.id);
    assert.deepEqual(Object.keys(mine.activity).sort(), [
      'chatId',
      'label',
      'needsYou',
      'since',
      'state',
    ]);
    assert.equal(mine.activity.state, 'idle');
    assert.equal(mine.faceCustom, false);
    assert.equal(mine.face.v, 1);

    const s = open();
    await s.ready;
    assert.equal(
      (
        await post(`/api/v1/chats/${chat.id}/messages`, {
          operationId: randomUUID(),
          text: 'SENTINEL_USER_BODY password=hunter2',
        })
      ).status,
      202,
    );
    const busy = await s.next(
      (f) =>
        f.event === 'bot.activity' &&
        f.data.resources.botId === bot.id &&
        ['thinking', 'writing', 'working'].includes(f.data.data.activity.state),
      Infinity,
    );
    reply();
    assert.equal(busy.data.data.activity.chatId, chat.id);
    await s.next(
      (f) => f.event === 'chat.updated' && f.data.resources.chatId === chat.id,
      Infinity,
    );
    const done = await s.next(
      (f) =>
        f.event === 'bot.activity' &&
        f.data.resources.botId === bot.id &&
        Number(f.data.cursor) > Number(busy.data.cursor) &&
        f.data.data.activity.state === 'idle',
      Infinity,
    );
    assert.equal(done.data.data.activity.needsYou, 0);
    await s.next(
      (f) => f.event === 'transcript.appended' && f.data.resources.chatId === chat.id,
      Infinity,
    );

    const all = JSON.stringify(runtime.events.buffer);
    for (const secret of [
      'SENTINEL_USER_BODY',
      'hunter2',
      'SENTINEL_REPLY_BODY',
      'SENTINEL_INSTRUCTIONS',
      'Planning',
    ])
      assert.doesNotMatch(all, new RegExp(secret));
    const allowed = new Set([
      'chatId',
      'botId',
      'jobId',
      'key',
      'tool',
      'accountContext',
      'activity',
      'chat',
      'account',
    ]);
    for (const event of runtime.events.buffer)
      for (const key of Object.keys(event.data))
        assert.ok(allowed.has(key), `${event.type} carries ${key}`);
    for (const frame of s.frames.filter((f) => f.event))
      assert.deepEqual(
        Object.keys(frame.data).filter(
          (key) => !['type', 'epoch', 'cursor', 'resources', 'data'].includes(key),
        ),
        [],
        `${frame.event} carries only the contract's fields`,
      );
    const last = runtime.events.lastId;
    runtime.live.refresh();
    runtime.live.refresh();
    assert.equal(runtime.events.lastId, last);
  },
);

test(
  'submitting a message publishes transcript.appended before the reply even on an unmonitored or cleared chat',
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-events-unmonitored-'));
    let releaseReply = () => {};
    let gate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model) => {
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'Finished reply' }],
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
      void gate.then(() => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    });
    t.after(async () => {
      releaseReply();
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'WhatsAppBot', instructions: 'Be helpful' });
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const { open, url, auth } = await fixture(t, { runtime });
    const s = open();
    await s.ready;

    await runtime.submit(desk.id, 'Hello before monitor', `wa-${randomUUID()}`, null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await s.next(
      (f) => f.event === 'transcript.appended' && f.data.resources.chatId === desk.id,
      5000,
    );
    const duringFirst = (
      await (await fetch(`${url}/api/v1/chats/${desk.id}/transcript`, { headers: auth })).json()
    ).data as {
      entries: Array<{ kind?: string; model?: Array<{ role?: string; content?: string }> }>;
    };
    assert.equal(
      duringFirst.entries.some(
        (entry) =>
          entry.kind === 'botroom.input' &&
          entry.model?.some(
            (message) => message.role === 'user' && message.content === 'Hello before monitor',
          ),
      ),
      true,
    );

    releaseReply();
    await s.next(
      (f) =>
        f.event === 'bot.activity' &&
        f.data.resources.botId === bot.id &&
        f.data.data.activity.state === 'idle',
      5000,
    );

    await runtime.clearConversation({
      botId: bot.id,
      account: 'owner',
      operationId: randomUUID(),
    });
    const clearCursor = runtime.events.lastId;
    gate = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });

    await runtime.submit(desk.id, 'Hello after clear', `wa-${randomUUID()}`, null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await s.next(
      (f) =>
        f.event === 'transcript.appended' &&
        f.data.resources.chatId === desk.id &&
        Number(f.data.cursor) > clearCursor,
      5000,
    );
    const duringSecond = (
      await (await fetch(`${url}/api/v1/chats/${desk.id}/transcript`, { headers: auth })).json()
    ).data as {
      entries: Array<{ kind?: string; model?: Array<{ role?: string; content?: string }> }>;
    };
    assert.equal(
      duringSecond.entries.some(
        (entry) =>
          entry.kind === 'botroom.input' &&
          entry.model?.some(
            (message) => message.role === 'user' && message.content === 'Hello after clear',
          ),
      ),
      true,
    );
    releaseReply();
  },
);
