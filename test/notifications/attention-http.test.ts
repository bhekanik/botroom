import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string };

const origin = 'http://localhost:4331';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-attention-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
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
  const call = async (path: string, { json, auth = {}, method }: Call = {}) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...auth,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body:
        text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    };
  };
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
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
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          invite: new URL(invite.url).hash.slice(8),
          name: 'Naledi',
          password,
        }),
      }),
    ),
  };
  const token = async (input: Record<string, unknown>) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const insert = runtime.store.db.prepare(
    'INSERT INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,?,?,?)',
  );
  const desk = async (name: string, replies = 0, failures = 0) => {
    const bot = (
      await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth: owner })
    ).body.data;
    const chatId = (await call('/api/v1/desks', { json: { botId: bot.id }, auth: owner })).body.data
      .chatId;
    for (let index = 0; index < replies; index++)
      insert.run(chatId, JSON.stringify([`${name}-${index}`, 0]), 'reply', Date.now());
    for (let index = 0; index < failures; index++)
      insert.run(chatId, JSON.stringify([`${name}-failed-${index}`, 0]), 'failure', Date.now());
    return { bot, chatId };
  };
  const list = async (auth: Headers, chat?: string) =>
    (await call(`/api/v1/attention${chat ? `?chat=${chat}` : ''}`, { auth })).body.data;
  return { call, owner, naledi, token, desk, list, runtime };
}

test('a session reads its list and leaves receipts; a stale or foreign request changes nothing; another account cannot reach the chat', async (t) => {
  const h = await household(t);
  const { chatId } = await h.desk('Larder', 2, 1);
  const first = await h.list(h.owner, chatId);
  assert.deepEqual(
    [
      first.unread.length,
      first.items.filter((item: { kind: string }) => item.kind === 'result').length,
      first.items.filter((item: { kind: string }) => item.kind === 'failure').length,
    ],
    [3, 2, 1],
  );
  const [one, two, failed] = first.unread.map((event: { eventId: number }) => event.eventId);
  const roster = await h.list(h.owner);
  assert.equal(
    roster.items.find((item: { eventId?: number }) => item.eventId === one)?.messageKey,
    first.unread[0].messageKey,
  );
  assert.deepEqual(
    (await h.list(h.naledi)).chats,
    [],
    'a private chat is not in the other account’s list',
  );
  const theirs = (await h.list(h.naledi)).context;
  assert.notEqual(theirs, first.context);

  const receipt = (json: Record<string, unknown>) =>
    h.call('/api/v1/attention/receipts', { json, auth: h.owner });
  assert.equal(
    (await receipt({ chatId, context: 'old', eventIds: [one] })).status,
    409,
    'a tab of another session',
  );
  assert.equal(
    (await receipt({ chatId, context: first.context, eventIds: [one], accountId: 'forged' }))
      .status,
    400,
  );
  assert.equal((await receipt({ chatId, context: first.context, eventIds: [] })).status, 400);
  assert.equal(
    (
      await h.call('/api/v1/attention/receipts', {
        json: { chatId, context: theirs, eventIds: [one] },
        auth: h.naledi,
      })
    ).status,
    404,
    'not even with its own session',
  );
  assert.equal(
    (await receipt({ chatId: 'nope', context: first.context, eventIds: [one] })).status,
    404,
  );
  const other = await h.desk('Pantry', 1);
  const elsewhere = (await h.list(h.owner, other.chatId)).unread[0].eventId;
  for (const eventIds of [[9999], [elsewhere], [one, elsewhere]])
    assert.equal((await receipt({ chatId, context: first.context, eventIds })).status, 400);
  assert.equal((await h.list(h.owner, other.chatId)).unread.length, 1, 'another chat’s event');
  assert.equal((await h.list(h.owner, chatId)).unread.length, 3, 'a mixed request marks nothing');
  assert.deepEqual((await receipt({ chatId, context: first.context, eventIds: [one] })).body.data, {
    saved: true,
  });
  assert.equal(
    (await receipt({ chatId, context: first.context, eventIds: [one] })).status,
    200,
    'a repeat is a no-op',
  );
  assert.equal((await h.list(h.owner, chatId)).unread.length, 2);

  const through = async (auth: Headers, json: Record<string, unknown>) =>
    h.call('/api/v1/attention/read-through', { json, auth });
  assert.equal((await through(h.naledi, { through: failed, chatId, context: theirs })).status, 404);
  assert.equal(
    (await through(h.naledi, { through: failed, context: theirs })).body.data.marked,
    0,
    'another account marks nothing of this one',
  );
  for (const bad of [{ through: 0 }, { through: 'x' }, { through: failed, eventIds: [1] }])
    assert.equal(
      (await through(h.owner, { ...bad, context: first.context })).status,
      400,
      JSON.stringify(bad),
    );
  assert.equal((await through(h.owner, { through: failed, context: 'old' })).status, 409);
  assert.deepEqual(
    (await through(h.owner, { through: failed, context: first.context })).body.data,
    { saved: true, marked: 1 },
  );
  assert.deepEqual(
    (await h.list(h.owner, chatId)).unread.map((event: { eventId: number; kind: string }) => [
      event.eventId,
      event.kind,
    ]),
    [[failed, 'failure']],
    'a failure is never marked, only seen',
  );
  assert.equal(
    (await through(h.owner, { through: failed, context: first.context })).body.data.marked,
    0,
    'a retry marks nothing',
  );
  assert.ok(two > one);

  const mark = (path: string, json: Record<string, unknown>, auth: Headers = h.owner) =>
    h.call(`/api/v1/attention/${path}`, { json, auth });
  assert.equal(
    (await mark('seen', { chatId, runId: 'not-a-run', context: first.context })).status,
    400,
  );
  assert.equal((await mark('seen', { chatId, runId: 'x', context: 'old' })).status, 409);
  assert.deepEqual(
    (await mark('present', { chatId, viewId: 'tab', context: first.context })).body.data,
    { saved: true },
  );
  assert.equal((await mark('present', { chatId, viewId: 'tab', context: 'old' })).status, 409);
  assert.equal(
    (await mark('present', { chatId, viewId: 'tab', context: first.context, extra: 1 })).status,
    400,
  );
  assert.equal(
    (await mark('present', { chatId, viewId: 'tab', context: theirs }, h.naledi)).status,
    404,
    'a view cannot claim a chat it cannot see',
  );
  assert.deepEqual(
    (await mark('present', { chatId: null, viewId: 'tab', context: first.context })).body.data,
    { saved: true },
  );
  assert.equal((await h.call('/api/v1/attention', {})).status, 401);
});

test('a reply after a deleted bot is unread and colours its dot, though the deleted bot had the newest event and a receipt', async (t) => {
  const h = await household(t);
  const gone = await h.desk('Gone', 1);
  const first = await h.list(h.owner, gone.chatId);
  assert.equal(
    (
      await h.call('/api/v1/attention/receipts', {
        json: { chatId: gone.chatId, context: first.context, eventIds: [first.unread[0].eventId] },
        auth: h.owner,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${gone.bot.id}/delete`, {
        json: { confirmName: 'Gone' },
        auth: h.owner,
      })
    ).status,
    200,
  );
  const next = await h.desk('Next', 1);
  assert.deepEqual(
    (await h.list(h.owner, next.chatId)).unread.map((event: { chatId: string }) => event.chatId),
    [next.chatId],
  );
  const roster = (await h.call('/api/v1/state', { auth: h.owner })).body.data.bots.find(
    (bot: { id: string }) => bot.id === next.bot.id,
  ).roster;
  assert.equal(roster.signal, 'reply');
});

test('a read token reads the list and a token narrowed to bots reads only those bots; no token leaves a receipt or touches a device', async (t) => {
  const h = await household(t);
  const alpha = await h.desk('Alpha', 1),
    beta = await h.desk('Beta', 1);
  const wide = await h.token({ scopes: ['read'] });
  assert.deepEqual(
    (await h.list(wide)).chats
      .filter((row: { unread: number }) => row.unread)
      .map((row: { botId: string }) => row.botId)
      .sort(),
    [alpha.bot.id, beta.bot.id].sort(),
  );
  const narrowed = await h.token({ scopes: ['read'], bots: [alpha.bot.id] });
  const seen = await h.list(narrowed, alpha.chatId);
  assert.deepEqual(
    [
      seen.chats.map((row: { botId: string }) => row.botId),
      seen.items.map((item: { chatId: string }) => item.chatId),
      seen.unread.length,
    ],
    [[alpha.bot.id], [alpha.chatId], 1],
  );
  const other = await h.call(`/api/v1/attention?chat=${beta.chatId}`, { auth: narrowed });
  assert.deepEqual([other.status, other.body.error.message], [404, 'Chat not found.']);
  assert.equal(
    (await h.call('/api/v1/attention', { auth: await h.token({ scopes: ['chat'] }) })).status,
    403,
    'a chat token does not read the list',
  );

  const context = (await h.list(h.owner)).context;
  const event = (await h.list(h.owner, alpha.chatId)).unread[0].eventId;
  const everyone = await h.token({ scopes: ['read', 'chat'] });
  const device = {
    endpoint: 'https://fcm.googleapis.com/send/x',
    keys: { p256dh: 'x', auth: 'y' },
  };
  const sessionOnly: [string, string, unknown?][] = [
    ['POST', '/api/v1/attention/receipts', { chatId: alpha.chatId, context, eventIds: [event] }],
    ['POST', '/api/v1/attention/read-through', { through: event, context }],
    ['POST', '/api/v1/attention/seen', { chatId: alpha.chatId, runId: 'x', context }],
    ['POST', '/api/v1/attention/present', { chatId: alpha.chatId, viewId: 'tab', context }],
    ['GET', '/api/v1/push'],
    ['POST', '/api/v1/push/subscriptions', device],
    ['POST', '/api/v1/push/subscriptions/remove', { endpoint: device.endpoint }],
    ['POST', '/api/v1/push/test', { endpoint: device.endpoint }],
  ];
  for (const [method, path, json] of sessionOnly)
    assert.equal(
      (await h.call(path, { method, json, auth: everyone })).status,
      403,
      `${method} ${path}`,
    );
  assert.equal((await h.list(h.owner, alpha.chatId)).unread.length, 1, 'nothing was marked');
});

test('a session reads the push key, subscribes a device of a known push service and removes only its own', async (t) => {
  const h = await household(t);
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const device = {
    endpoint: 'https://fcm.googleapis.com/send/attention-http',
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
  const rows = () =>
    h.runtime.store.db.prepare('SELECT account FROM push_subscriptions').all().length;
  const key = await h.call('/api/v1/push', { auth: h.owner });
  assert.equal(key.status, 200);
  assert.equal(
    (await h.call('/api/v1/push', { auth: h.naledi })).body.data.publicKey,
    key.body.data.publicKey,
    'one key for the server',
  );
  assert.deepEqual(
    (await h.call('/api/v1/push/subscriptions', { json: device, auth: h.owner })).body.data,
    { subscribed: true },
  );
  assert.equal(
    (await h.call('/api/v1/push/subscriptions', { json: { ...device, extra: 1 }, auth: h.owner }))
      .status,
    400,
  );
  assert.equal(
    (
      await h.call('/api/v1/push/subscriptions', {
        json: { ...device, endpoint: 'https://example.test/x' },
        auth: h.owner,
      })
    ).status,
    400,
    'a service that is not a push service',
  );
  assert.equal(
    (await h.call('/api/v1/push/test', { json: { endpoint: device.endpoint }, auth: h.naledi }))
      .status,
    404,
    'another account cannot test this device',
  );
  assert.equal(
    (
      await h.call('/api/v1/push/subscriptions/remove', {
        json: { endpoint: device.endpoint },
        auth: h.naledi,
      })
    ).status,
    200,
  );
  assert.equal(rows(), 1, 'it did not remove the owner’s device');
  assert.deepEqual(
    (
      await h.call('/api/v1/push/subscriptions/remove', {
        json: { endpoint: device.endpoint },
        auth: h.owner,
      })
    ).body.data,
    { subscribed: false },
  );
  assert.equal(rows(), 0);
  assert.equal((await h.call('/api/v1/push')).status, 401);
});
