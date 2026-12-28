import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { parseHomeAssistant } from '../../contracts/generated/client.generated.mjs';

import { fixture, bounded, receipt } from '../support/paid-spend-fixture.ts';
import { DG_A, GROQ_A, WEBM } from '../support/voice-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string; headers?: Headers; body?: BodyInit };

const origin = 'http://localhost:4332';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

test('Check again preserves an offline failure and coalesces owned service reads. Tokens cannot dispatch it', async (t) => {
  const h = await household(t);
  let sent = 0;
  const { code } = h.runtime.execution.createEnrollment({
    account: 'owner',
    capabilities: ['tool:gog'],
    botIds: ['*'],
    access: 'off',
  });
  const worker = h.runtime.execution.enroll({ code, name: 'Synthetic connector Mac' });
  const connect = () => {
    const socket = new EventEmitter() as EventEmitter & WorkerSocket;
    socket.readyState = 1;
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    socket.send = (message) => {
      const m = JSON.parse(message);
      if (m.type !== 'execute') return;
      sent++;
      setTimeout(
        () =>
          h.runtime.execution.receive(
            worker.workerId,
            fake<WorkerMessage>({
              type: 'complete',
              jobId: m.job.id,
              generation: m.generation,
              status: 'completed',
              result: { output: '{"files":[]}', exitCode: 0 },
            }),
          ),
        20,
      );
    };
    h.runtime.execution.attach(worker.workerId, socket);
    h.runtime.execution.receive(
      worker.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: {
          capabilities: ['tool:gog'],
          connectors: { gog: { accounts: ['owner@example.com'] } },
          platform: 'test',
          resources: { freeMemory: 1, cpuLoad: 0 },
        },
      }),
    );
    return socket;
  };
  const socket = connect();
  h.runtime.connectorChecks.record(
    'owner',
    { id: worker.workerId, name: 'Synthetic connector Mac' },
    'owner@example.com',
    'drive',
    { code: 'sign_in_expired' },
  );
  h.runtime.connectorChecks.record(
    'owner',
    { id: worker.workerId, name: 'Synthetic connector Mac' },
    'owner@example.com',
    'sheets',
    { code: 'sign_in_expired' },
  );
  const input = { workerId: worker.workerId, email: 'owner@example.com', service: 'drive' };
  const path = '/api/v1/connectors/check';
  assert.equal((await h.call(path, { json: input, auth: h.naledi })).status, 404);
  assert.equal((await h.call(path, { json: input, auth: await h.token() })).status, 403);
  assert.equal(
    (await h.call(path, { json: { ...input, service: 'arbitrary-command' }, auth: h.owner }))
      .status,
    400,
  );
  assert.equal(sent, 0);
  const standing = h.runtime.connectorChecks.problems('owner');
  socket.close();
  const offline = await h.call(path, { json: input, auth: h.owner });
  assert.equal(offline.status, 200, JSON.stringify(offline.body));
  assert.equal(offline.body.data.code, 'sign_in_expired');
  assert.equal(sent, 0, 'an offline manual check dispatches no read');
  assert.deepEqual(h.runtime.connectorChecks.problems('owner'), standing);
  connect();
  const results = await Promise.all([
    h.call(path, { json: input, auth: h.owner }),
    h.call(path, { json: input, auth: h.owner }),
    h.call(path, { json: { ...input, service: 'sheets' }, auth: h.owner }),
  ]);
  for (const response of results) {
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.code, 'ok');
    assert.equal(response.body.data.workerId, worker.workerId);
  }
  assert.equal(sent, 2, 'one read per service, even when two checks finish together');
  assert.equal(h.runtime.connectorChecks.problems('owner').length, 0);

  h.runtime.connectorChecks.record(
    'owner',
    { id: worker.workerId, name: 'Synthetic connector Mac' },
    'owner@example.com',
    'drive',
    { code: 'not_signed_in' },
  );
  const dismiss = '/api/v1/connectors/check/dismiss';
  const pair = { workerId: worker.workerId, email: 'owner@example.com' };
  assert.equal((await h.call(dismiss, { json: pair, auth: h.naledi })).status, 404);
  assert.equal(
    (await h.call(dismiss, { json: { ...pair, service: 'drive' }, auth: h.owner })).status,
    400,
  );
  assert.equal(h.runtime.connectorChecks.problems('owner').length, 1);
  const dismissed = await h.call(dismiss, { json: pair, auth: h.owner });
  assert.equal(dismissed.status, 200, JSON.stringify(dismissed.body));
  assert.deepEqual(dismissed.body.data, { ...pair, dismissed: 1 });
  assert.equal(h.runtime.connectorChecks.problems('owner').length, 0);
});

async function household(
  t: TestContext,
  {
    appConnections = {},
    origin: appOrigin = origin,
  }: Pick<RuntimeOptions, 'appConnections'> & { origin?: string } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-settings-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    appConnections,
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin: appOrigin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: appOrigin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (path: string, { json, auth = {}, method, headers = {}, body }: Call = {}) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined && body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(json === undefined && body === undefined
          ? {}
          : { 'content-type': 'application/json', origin: appOrigin }),
        ...auth,
        ...headers,
      },
      ...(json === undefined
        ? body === undefined
          ? {}
          : { body }
        : { body: JSON.stringify(json) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body:
        text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    };
  };
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: appOrigin,
          'tailscale-user-login': ownerLogin,
        },
        body: JSON.stringify({ name: 'Alex', password }),
      }),
    ),
  };
  const invite = (
    await call('/api/access/invite', { json: { email: 'naledi@example.test' }, auth: owner })
  ).body;
  const naledi = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: appOrigin },
        body: JSON.stringify({
          invite: new URL(invite.url).hash.slice(8),
          name: 'Naledi',
          password,
        }),
      }),
    ),
  };
  const token = async (input?: { scopes?: string[]; bots?: string[] | null }) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string) => {
    const bot = (
      await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth: owner })
    ).body.data;
    const desk = (await call('/api/v1/desks', { json: { botId: bot.id }, auth: owner })).body.data;
    return { bot, chatId: desk.chatId };
  };
  return { call, owner, naledi, token, make, runtime, url };
}

test("a session changes a bot's job and puts it back; a member cannot change the owner's bot", async (t) => {
  const h = await household(t);
  const { bot } = await h.make('Alpha');
  const changed = await h.call('/api/v1/preferences/change', {
    json: {
      botId: bot.id,
      setting: 'responsibility',
      value: 'Keep the books.',
      expectedRevision: 0,
    },
    auth: h.owner,
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(h.runtime.store.bot(bot.id).instructions, 'Keep the books.');
  assert.equal(
    (
      await h.call('/api/v1/preferences/change', {
        json: { botId: bot.id, setting: 'responsibility', value: 'Stale.', expectedRevision: 0 },
        auth: h.owner,
      })
    ).status,
    400,
    'a stale revision',
  );
  assert.equal(
    (
      await h.call('/api/v1/preferences/change', {
        json: {
          botId: bot.id,
          setting: 'responsibility',
          value: 'Mine now.',
          expectedRevision: changed.body.data.revision,
        },
        auth: h.naledi,
      })
    ).status,
    404,
    'a bot she cannot see',
  );
  const undone = await h.call('/api/v1/preferences/undo', {
    json: {
      botId: bot.id,
      id: changed.body.data.auditId,
      expectedRevision: changed.body.data.auditId,
    },
    auth: h.owner,
  });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(h.runtime.store.bot(bot.id).instructions, 'Alpha helps.');
  assert.equal(
    (
      await h.call('/api/v1/preferences/undo', {
        json: {
          botId: bot.id,
          id: changed.body.data.auditId,
          expectedRevision: changed.body.data.auditId,
        },
        auth: h.naledi,
      })
    ).status,
    404,
  );
});

test("a read token reads the doctor and a reply's card; a chat token answers in its own conversations; no token reaches a setting, a key or a connection", async (t) => {
  const h = await household(t);
  const alpha = await h.make('Alpha'),
    beta = await h.make('Beta');
  const read = await h.token({ scopes: ['read'] });
  assert.equal((await h.call('/api/v1/doctor', { auth: read })).status, 200);
  assert.equal(
    (
      await h.call('/api/v1/doctor', {
        auth: await h.token({ scopes: ['read'], bots: [alpha.bot.id] }),
      })
    ).status,
    403,
    'the doctor reads every conversation',
  );
  assert.equal(
    (await h.call('/api/v1/doctor', { auth: await h.token({ scopes: ['chat'] }) })).status,
    403,
  );

  const named = await h.token({ scopes: ['read', 'chat'], bots: [alpha.bot.id] });
  const mine = await h.call(`/api/v1/chats/${alpha.chatId}/html-card?call=nope`, { auth: named });
  const theirs = await h.call(`/api/v1/chats/${beta.chatId}/html-card?call=nope`, { auth: named });
  assert.deepEqual(
    [mine.status, mine.body.error.message, theirs.status, theirs.body.error.message],
    [404, 'Card not found.', 404, 'Chat not found.'],
    "another bot's chat looks absent",
  );
  for (const [path, json] of [
    [
      `/api/v1/chats/${beta.chatId}/questions/q/answer`,
      { fingerprint: 'f', expectedRevision: 0, action: 'cancel' },
    ],
    [`/api/v1/chats/${beta.chatId}/setting-cards/c/cancel`, {}],
    [`/api/v1/chats/${beta.chatId}/doctor/skip`, { actionId: 'doctor-x-1' }],
  ] satisfies [string, unknown][]) {
    assert.equal((await h.call(path, { json, auth: named })).status, 404, path);
  }
  assert.equal(
    (
      await h.call(`/api/v1/chats/${alpha.chatId}/questions/q/answer`, {
        json: { fingerprint: 'f', expectedRevision: 0, action: 'cancel' },
        auth: named,
      })
    ).status,
    400,
    'its own conversation reaches the runtime, which finds no such question',
  );
  assert.equal(
    (await h.call('/api/v1/media/image?u=https%3A%2F%2Fexample.test%2Fa.png&s=bad', { auth: read }))
      .status,
    403,
    'only an address the server signed loads',
  );

  const wide = await h.token({ scopes: ['read', 'chat'] });
  const session: [string, unknown?][] = [
    ['/api/v1/settings/connection'],
    ['/api/v1/voice'],
    ['/api/v1/web-search'],
    ['/api/v1/home-assistant'],
    ['/api/v1/settings/timezone', { timezone: 'UTC' }],
    ['/api/v1/settings/view', { nerdView: true }],
    [`/api/v1/chats/${alpha.chatId}/setting-cards/c/answer`, { timezone: 'UTC' }],
    ['/api/v1/preferences/change', { botId: alpha.bot.id, setting: 'responsibility', value: 'x' }],
    ['/api/v1/preferences/undo', { botId: alpha.bot.id, id: 1, expectedRevision: 1 }],
    [
      `/api/v1/chats/${alpha.chatId}/onboarding`,
      { botId: alpha.bot.id, expectedRevision: 0, action: 'pause' },
    ],
    ['/api/v1/voice/settings', { speed: 1 }],
    ['/api/v1/voice/keys', { provider: 'groq', key: 'x' }],
    ['/api/v1/voice/keys/remove', { provider: 'groq' }],
    ['/api/v1/voice/providers', { provider: 'x', config: {} }],
    ['/api/v1/voice/providers/remove', { provider: 'x' }],
    ['/api/v1/voice/speak', { text: 'x' }],
    ['/api/v1/web-search/key', { provider: 'tavily', key: 'x' }],
    ['/api/v1/web-search/key/remove', { provider: 'tavily' }],
    ['/api/v1/home-assistant/connect', { url: 'https://x.test', token: 'x' }],
    ['/api/v1/home-assistant/remove', {}],
    ['/api/v1/doctor/run', {}],
    ['/api/v1/doctor/settings', { enabled: false }],
  ];
  for (const [path, json] of session)
    assert.equal((await h.call(path, { ...(json ? { json } : {}), auth: wide })).status, 403, path);
  assert.equal(
    (
      await h.call('/api/v1/voice/transcribe', {
        method: 'POST',
        body: Buffer.alloc(10),
        headers: { 'content-type': 'audio/webm', origin },
        auth: wide,
      })
    ).status,
    403,
  );
  assert.equal(h.runtime.store.bot(alpha.bot.id).instructions, 'Alpha helps.', 'nothing changed');
});

test('a timezone card answers once, in its own conversation, and no answer grants everything', async (t) => {
  const h = await household(t);
  const { chatId, bot } = await h.make('Alpha');
  const other = await h.make('Beta');
  const input = { timezone: 'Asia/Tokyo' };
  const card = h.runtime.settingCards.request({
    chatId,
    requestId: 'card-request',
    schedule: { prompt: 'Brush teeth', time: '08:00' },
  });
  const card_ = (id: string) => `/api/v1/chats/${id}/setting-cards/${card.id}`;
  assert.equal(
    (await h.call(`${card_(other.chatId)}/answer`, { json: input, auth: h.owner })).status,
    400,
    'a card of another conversation',
  );
  assert.equal(
    (await h.call(`${card_(chatId)}/answer`, { json: { timezone: {} }, auth: h.owner })).status,
    400,
  );
  assert.equal(h.runtime.store.settings().timezone, null);
  assert.equal(
    (await h.call(`${card_(chatId)}/answer`, { json: input, auth: h.owner })).status,
    200,
  );
  assert.equal(
    (await h.call(`${card_(chatId)}/answer`, { json: input, auth: h.owner })).status,
    200,
    'the same answer again is the same answer',
  );
  assert.deepEqual(
    [h.runtime.store.settings().timezone, h.runtime.automation.proposals().length],
    ['Asia/Tokyo', 1],
  );
  assert.equal(
    (await h.call(`${card_(chatId)}/cancel`, { json: {}, auth: h.owner })).status,
    400,
    'an answered card cannot be cancelled',
  );

  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/onboarding`, {
        json: {
          botId: bot.id,
          expectedRevision: 0,
          action: 'answer',
          answer: 'Research',
          grants: ['*'],
        },
        auth: h.owner,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/questions/q/answer`, {
        json: { fingerprint: 'f', expectedRevision: 0, action: 'answer', answer: 'x', owner: true },
        auth: h.owner,
      })
    ).status,
    400,
  );
});

test(
  'authenticated voice disconnect cancels the provider through the real Node listener',
  { timeout: 20_000 },
  async (t) => {
    const h = await household(t);
    const context = (await h.call('/api/v1/settings/connection', { auth: h.owner })).body.data
      .context;
    h.runtime.voice.keys.set('owner', 'deepgram', DG_A);
    h.runtime.voice.keys.set('owner', 'groq', GROQ_A);
    for (const kind of ['speak', 'transcribe']) {
      for (const output of [false, true]) {
        const f = await fixture(t, { output });
        Object.assign(h.runtime.voice.endpoints, { deepgram: f.url, groq: f.url });
        h.runtime.voice.fetchImpl = (url, init) => {
          assert.equal(new URL(url as string | URL).origin, f.url);
          return fetch(url, init);
        };
        const controller = new AbortController();
        const provider = kind === 'speak' ? 'deepgram' : 'groq';
        const request = fetch(
          `${h.url}/api/v1/voice/${kind}${kind === 'transcribe' ? '?provider=groq' : ''}`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              ...h.owner,
              origin,
              'x-botroom-context': context,
              'content-type': kind === 'speak' ? 'application/json' : 'audio/webm',
            },
            body:
              kind === 'speak'
                ? JSON.stringify({ text: 'Synthetic HTTP cancellation', provider })
                : WEBM,
          },
        );
        const finished = assert.rejects(request, (error) => error === controller.signal.reason);
        await bounded(f.accepted.promise);
        controller.abort();
        await bounded(finished);
        await bounded(f.disconnected.promise);
        assert.equal(f.state.calls, 1);
        assert.equal(f.state.activeSockets, 0);
        receipt({
          adapter: kind,
          control: 'authenticated HTTP disconnect',
          output,
          dispatches: f.state.calls,
          activeSockets: 0,
        });
      }
    }
    assert.equal(h.runtime.voice.holds.unknown('owner').length, 4);
    assert.equal(
      (
        h.runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM cost_events WHERE source='speech'")
          .get() as { n: number }
      ).n,
      0,
    );
  },
);

test('home assistant generated: all three listener results retain the account view and v1 refusals', async (t) => {
  const h = await household(t),
    home = h.runtime.homeAssistant;
  const key = 'home-assistant-fixture-0123456789';
  const calls: (string | URL | Request)[] = [];
  home.fetchImpl = async (url, init) => {
    assert.equal(String(url), 'https://home.example.com/api/');
    assert.equal(init!.method, 'GET');
    calls.push(url);
    return (init!.headers as Headers).authorization === `Bearer ${key}`
      ? Response.json({ message: 'API running.' })
      : Response.json({}, { status: 401 });
  };
  const parsed = async (path: string, json?: unknown) => {
    const answer = await h.call(`/api/v1/home-assistant${path}`, {
      auth: h.owner,
      ...(json === undefined ? {} : { json }),
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(parseHomeAssistant(answer.body.data), home.view('owner'));
    return answer.body.data;
  };
  assert.equal((await parsed('')).readable, null);
  const refused = await h.call('/api/v1/home-assistant/connect', {
    auth: h.owner,
    json: { url: 'https://home.example.com', token: 'rejected-fixture-token-0123456789' },
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'invalid_input');
  assert.match(refused.body.error.message, /didn’t accept that token/);
  assert.equal(home.view('owner').connected, false);
  assert.equal(
    (await parsed('/connect', { url: 'https://home.example.com', token: key })).readable,
    true,
  );
  const member = await h.call('/api/v1/home-assistant', { auth: h.naledi });
  assert.equal(parseHomeAssistant(member.body.data).connected, false);
  home.db.prepare("UPDATE provider_keys SET version=0 WHERE provider='home_assistant'").run();
  assert.equal((await parsed('')).readable, false);
  assert.equal((await parsed('/remove', {})).connected, false);
  assert.equal(calls.length, 2, 'only scripted token checks run');
});

test('a deny rule on a preference refuses the timezone before it changes', async (t) => {
  const h = await household(t);
  h.runtime.policy.save({
    rule: { scope: 'global', action: 'preference', decision: 'deny', resource: 'timezone' },
    expectedRevision: h.runtime.policy.revision,
  });
  assert.equal(
    (
      await h.call('/api/v1/settings/timezone', {
        json: { timezone: 'UTC' },
        auth: h.owner,
      })
    ).status,
    403,
  );
  assert.equal(h.runtime.store.settings().timezone, null);
  assert.equal(
    (
      h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM preference_audit').get() as {
        n: number;
      }
    ).n,
    0,
  );
});

test('app connections use owner sessions over HTTP and never expose Composio IDs or another person’s accounts', async (t) => {
  const broker = new FixtureComposio();
  const h = await household(t, { appConnections: { broker } });
  const path = '/api/v1/managed-connections';
  const command = (value: unknown, auth: Headers = h.owner) => h.call(path, { json: value, auth });
  assert.equal((await h.call(path)).status, 401);
  const personalToken = await h.token();
  assert.equal((await h.call(path, { auth: personalToken })).status, 403);
  assert.equal(
    (await command({ action: 'connect', app: 'googlesuper', services: ['gmail'] }, personalToken))
      .status,
    403,
  );
  assert.equal((await h.call(path, { auth: h.owner })).body.data.available, true);
  for (let i = 0; i < 2; i++) {
    const start = await command({ action: 'connect', app: 'googlesuper', services: ['gmail'] });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    assert.match(start.body.data.connect.url, /^https:\/\//);
  }
  const checked = await command({ action: 'check' });
  assert.equal(checked.status, 200, JSON.stringify(checked.body));
  const gmail = checked.body.data.view.apps.find((app: { id: string }) => app.id === 'googlesuper');
  assert.deepEqual(
    gmail.connections.map((c: { identity: string; state: string }) => [c.identity, c.state]),
    [
      ['first@example.test', 'ready'],
      ['second@example.test', 'ready'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(checked.body), /ca_|botroom_|x-api-key/);
  const other = (await h.call(path, { auth: h.naledi })).body.data;
  assert.ok(other.apps.every((app: { connections: unknown[] }) => app.connections.length === 0));
  assert.equal(
    (await command({ action: 'remove', connectionId: gmail.connections[0].id }, h.naledi)).status,
    404,
  );
  assert.equal(
    (
      await command({
        action: 'connect',
        app: 'googlesuper',
        services: ['gmail'],
        processingAccepted: true,
      })
    ).status,
    400,
  );
  assert.equal((await command({ action: 'connect', app: 'dropbox' })).status, 400);
  const removed = await command({ action: 'remove', connectionId: gmail.connections[0].id });
  assert.deepEqual(
    removed.body.data.view.apps
      .find((app: { id: string }) => app.id === 'googlesuper')
      .connections.map((c: { identity: string }) => c.identity),
    ['second@example.test'],
  );
});

test('a Treg key stays on its account when paused, replaced and removed', async (t) => {
  const h = await household(t);
  h.runtime.webSearch.fetchImpl = async () => Response.json({ org_id: 1 });
  const path = '/api/v1/web-search/key';
  const save = async (json: unknown) => {
    const reply = await h.call(path, { auth: h.owner, json });
    assert.equal(reply.status, 200);
    return reply.body.data.treg;
  };
  const key = 'treg_' + randomUUID();
  assert.deepEqual(await save({ provider: 'treg', key }), {
    connected: true,
    enabled: true,
    last4: key.slice(-4),
    readable: true,
  });
  const other = await h.call('/api/v1/web-search', { auth: h.naledi });
  assert.equal(other.body.data.treg.connected, false);
  assert.equal((await save({ provider: 'treg', enabled: false })).enabled, false);
  assert.equal((await save({ provider: 'treg', key: 'treg_' + randomUUID() })).enabled, false);
  assert.equal((await save({ provider: 'treg', enabled: true })).enabled, true);
  const removed = await h.call(path + '/remove', { auth: h.owner, json: { provider: 'treg' } });
  assert.equal(removed.body.data.treg.connected, false);
});
