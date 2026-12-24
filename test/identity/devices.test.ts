import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string; media?: string };

const origin = 'http://localhost:4331',
  password = 'only-a-test-password-9274',
  topic = 'xyz.planetaryescape.Botroom';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const registration = (n = 1) => ({
  token: n.toString(16).padStart(64, '0'),
  platform: 'ios',
  environment: 'production',
  bundleId: topic,
  appBuild: '202611131009',
});
async function household(t: TestContext, configured = true) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-devices-'));
  const keyFile = join(dir, 'fixture.p8');
  await writeFile(keyFile, 'fake provider does not sign');
  const sent: { payload: { kind?: string }; token: string }[] = [];
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    keySecret: 'disposable-test-secret-0123456789abcdef',
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    push: {
      apns: {
        config: configured ? { keyFile, keyId: 'KEYID12345', teamId: 'TEAMID1234', topic } : null,
        log() {},
        provider: () => ({
          shutdown() {},
          send: async (notification, token) => {
            sent.push({
              payload: JSON.parse(
                (notification as typeof notification & { compile(): string }).compile(),
              ),
              token,
            });
            return { sent: [{ device: token }], failed: [] };
          },
        }),
      },
    },
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin: 'owner@example.test',
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await access.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (
    path: string,
    { json, auth = {}, method, media = 'application/json' }: Call = {},
  ) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: { ...(json === undefined ? {} : { 'content-type': media, origin }), ...auth },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const signUp = async (name: string, email: string, invite?: string) => ({
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          'tailscale-user-login': 'owner@example.test',
        },
        body: JSON.stringify({ name, email, password, invite }),
      }),
    ),
  });
  const owner = await signUp('BK', 'owner@example.test');
  const invite = (
    await call('/api/access/invite', { json: { email: 'other@example.test' }, auth: owner })
  ).body;
  const other = await signUp('Other', 'other@example.test', new URL(invite.url).hash.slice(8));
  const signIn = async (currentPassword = password) => ({
    cookie: cookies(
      await fetch(url + '/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ email: 'owner@example.test', password: currentPassword }),
      }),
    ),
  });
  return { runtime, access, call, owner, other, sent, signIn, url };
}

test('device routes enforce authentication, strict input and per-account ownership', async (t) => {
  const h = await household(t);
  const register = (input: unknown, auth: Headers = h.owner, path = '/api/v1/devices') =>
    h.call(path, { json: input, auth });
  assert.equal((await register(registration(), {})).status, 401);
  const first = await register(registration());
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const id = first.body.data.id;
  const again = await register({ ...registration(), appBuild: '202611131010' });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.data, first.body.data);
  const listed = await h.call('/api/v1/devices', { auth: h.owner });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data.devices[0].appBuild, '202611131010');
  assert.equal(listed.body.data.devices[0].environment, 'production');
  assert.equal(JSON.stringify(listed.body).includes(registration().token), false);
  assert.equal('sessionContext' in listed.body.data.devices[0], false);
  const identity = await h.access.identity(h.owner);
  assert.equal(h.access.accountIdFor('owner'), identity!.accountId);
  assert.equal(h.access.sessionActive(identity!.context, 'owner'), true);
  const saved = h.runtime.devices.rows('owner')[0];
  assert.equal(saved!.sessionContext, (await h.access.identity(h.owner))!.context);
  assert.equal(saved!.bundleId, topic);
  assert.deepEqual((await h.call('/api/v1/devices', { auth: h.other })).body.data, { devices: [] });
  assert.deepEqual(
    (await h.call('/api/v1/devices/remove', { json: { id }, auth: h.other })).body.data,
    { removed: false },
  );
  for (const input of [
    null,
    {},
    { ...registration(), token: 'invalid' },
    { ...registration(), platform: 'linux' },
    { ...registration(), environment: 'testflight' },
    { ...registration(), appBuild: '' },
    { ...registration(), account: 'other' },
  ]) {
    assert.equal((await register(input)).status, 400, JSON.stringify(input));
  }
  assert.equal((await register({ ...registration(), bundleId: 'wrong.bundle' })).status, 422);
  assert.equal((await register(registration(), h.owner, '/api/v1/devices?extra=1')).status, 400);
  assert.equal((await h.call('/api/v1/devices?extra=1', { auth: h.owner })).status, 400);
  assert.equal(
    (await h.call('/api/v1/devices', { json: registration(), auth: h.owner, media: 'text/plain' }))
      .status,
    415,
  );
  const token = await h.call('/api/v1/tokens', {
    json: { name: 'test', scopes: ['read', 'chat'], bots: null, days: 7 },
    auth: h.owner,
  });
  const bearer = { authorization: `Bearer ${token.body.data.token}` };
  assert.equal((await register(registration(), bearer)).status, 403);
  assert.equal((await h.call('/api/v1/devices', { auth: bearer })).status, 403);
  const tested = await h.call('/api/v1/devices/test', { json: { id }, auth: h.owner });
  assert.equal(tested.status, 200, JSON.stringify(tested.body));
  assert.equal(tested.body.data.delivered, true);
  assert.equal(
    h.sent.some((row) => row.payload.kind === 'test'),
    true,
  );
  assert.deepEqual(
    (await h.call('/api/v1/devices/test', { json: { id }, auth: h.other })).body.data,
    { delivered: false },
  );
  const moved = await register(registration(), h.other);
  assert.equal(moved.status, 200);
  assert.equal(moved.body.data.id, id);
  assert.equal((await h.call('/api/v1/devices', { auth: h.owner })).body.data.devices.length, 0);
  for (let n = 2; n <= 12; n++)
    assert.equal((await register(registration(n), h.other)).status, 201);
  assert.equal((await h.call('/api/v1/devices', { auth: h.other })).body.data.devices.length, 10);
  assert.equal(
    (await h.call('/api/v1/devices', { auth: h.other })).body.data.devices.some(
      (row: { id: string }) => row.id === id,
    ),
    false,
  );
  const bot = (
    await h.call('/api/v1/bots', { json: { name: 'Butler', instructions: 'Help.' }, auth: h.owner })
  ).body.data;
  const mute = async (muted: boolean, auth: Headers = h.owner) =>
    h.call(`/api/v1/bots/${bot.id}/notifications`, {
      json: { operationId: crypto.randomUUID(), muted },
      auth,
    });
  assert.equal((await mute(true)).status, 200);
  assert.equal((await mute(true)).body.data.muted, true);
  assert.equal(
    (await h.call('/api/v1/state', { auth: h.owner })).body.data.bots.find(
      (row: { id: string }) => row.id === bot.id,
    ).notificationsMuted,
    true,
  );
  assert.equal((await mute(true, bearer)).status, 403);
  assert.equal((await mute(true, h.other)).status, 404);
  assert.equal((await mute(false)).body.data.muted, false);
  const ownId = (await register(registration(100))).body.data.id;
  assert.deepEqual(
    (await h.call('/api/v1/devices/remove', { json: { id: ownId }, auth: h.owner })).body.data,
    { removed: true },
  );
  assert.deepEqual(
    (await h.call('/api/v1/devices/remove', { json: { id: ownId }, auth: h.owner })).body.data,
    { removed: false },
  );
  await register(registration(101));
  assert.equal(h.runtime.devices.rows('owner').length, 1);
  const secondSession = await h.signIn();
  await register(registration(102), secondSession);
  assert.equal(h.runtime.devices.rows('owner').length, 2);
  const revoked = await h.call('/api/auth/change-password', {
    json: {
      currentPassword: password,
      newPassword: password + '-changed',
      revokeOtherSessions: true,
    },
    auth: h.owner,
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(await h.access.identity(h.owner), null);
  assert.equal(await h.access.identity(secondSession), null);
  assert.equal(
    h.runtime.devices.rows('owner').length,
    0,
    'password change ends the old sessions and removes all their devices',
  );
  const currentSession = await h.signIn(password + '-changed');
  await register(registration(103), currentSession);
  assert.equal(h.runtime.devices.rows('owner').length, 1);
  assert.equal(
    (await h.call('/api/auth/sign-out', { json: {}, auth: currentSession })).status,
    200,
  );
  assert.equal(
    h.runtime.devices.rows('owner').length,
    0,
    'sign-out hook removes devices immediately',
  );
});

test('Live Activity routes keep one account out of another account’s conversation', async (t) => {
  const h = await household(t);
  const bot = h.runtime.createBot({ name: 'Butler' });
  const desk = await h.call('/api/v1/desks', { json: { botId: bot.id }, auth: h.owner });
  assert.equal(desk.status < 300, true, JSON.stringify(desk.body));
  const chats = h.runtime.store.chats().filter((chat) => chat.botId === bot.id);
  const input = {
    activityId: 'activity-1',
    token: 'ab'.repeat(40),
    environment: 'production',
    botId: bot.id,
    chatId: chats[0]!.id,
    startedAt: Date.now(),
  };
  const register = (json: unknown, auth: Headers) =>
    h.call('/api/v1/live-activities', { json, auth });
  const saved = await register(input, h.owner);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await register(input, {})).status, 401);
  assert.equal((await register(input, h.other)).status, 404);
  assert.equal((await register({ ...input, token: 'not-hex' }, h.owner)).status, 400);
  const end = (auth: Headers) =>
    h.call('/api/v1/live-activities/end', { json: { activityId: 'activity-1' }, auth });
  assert.deepEqual((await end(h.other)).body.data, { ended: false });
  assert.deepEqual((await end(h.owner)).body.data, { ended: true });
});
