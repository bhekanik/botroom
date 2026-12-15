import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Runtime } from '../../server/runtime/compose.ts';

type Headers = Record<string, string>;

const origin = 'http://localhost:4320';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function scripted() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model) => {
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Okay.' }],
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

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-tokens-'));
  const runtime = await createRuntime(dir, {
    models: scripted(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const accessPath = join(dir, 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, {
    access,
    publicOrigin: origin,
    sse: { pingMs: 60_000 },
  });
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
  const request = (pathname: string, input?: unknown, auth: Headers = {}, headers: Headers = {}) =>
    viaV1(url, pathname, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        ...(input === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...auth,
        ...headers,
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  const json = async (...args: Parameters<typeof request>) => {
    const response = await request(...args);
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const register = await request(
    '/api/access/register',
    { name: 'Alex', password },
    {},
    { 'tailscale-user-login': ownerLogin },
  );
  assert.equal(register.status, 200);
  const owner = { cookie: cookies(register) };
  const invite = (await json('/api/access/invite', { email: 'naledi@example.test' }, owner)).body;
  const naledi = {
    cookie: cookies(
      await request('/api/access/register', {
        invite: new URL(invite.url).hash.slice(8),
        name: 'Naledi',
        password,
      }),
    ),
  };
  const sql = new DatabaseSync(accessPath);
  t.after(() => sql.close());
  const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });
  const make = async (input: Record<string, unknown>, auth: Headers = owner) => {
    const made = await json(
      '/api/v1/tokens',
      { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth,
    );
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return {
      id: made.body.data.id,
      auth: bearer(made.body.data.token),
      secret: made.body.data.token,
    };
  };
  const bots = {} as Record<
    'Alpha' | 'Beta',
    { bot: ReturnType<Runtime['createBot']>; chat: Awaited<ReturnType<Runtime['createChat']>> }
  >;
  for (const name of ['Alpha', 'Beta'] as const) {
    const bot = runtime.createBot({ name });
    bots[name] = { bot, chat: await runtime.createChat(bot.id) };
  }
  const idle = async (chatId: string) => {
    for (let i = 0; i < 300 && runtime.store.run(chatId); i++) await wait(20);
  };
  return { runtime, access, url, request, json, owner, naledi, sql, bearer, make, bots, idle };
}

const readerOf = async (response: Response, onData?: (text: string) => void) => {
  const reader = response.body!.getReader();
  const started = Date.now();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) onData?.(new TextDecoder().decode(value));
      if (done) break;
    }
  } catch {}
  return Date.now() - started;
};

test('a token is made only by a recent sign-in, is shown once, stored as a hash, and never names a bot the person cannot see', async (t) => {
  const h = await household(t);
  const made = await h.make({ bots: [h.bots.Alpha.bot.id], days: 30 });
  assert.match(made.secret, /^brt_[A-Za-z0-9_-]{43}$/);
  const stored = JSON.stringify(h.sql.prepare('SELECT * FROM personal_token').all());
  assert.ok(!stored.includes(made.secret), 'the secret is not stored');
  const listed = (await h.json('/api/v1/tokens', undefined, h.owner)).body.data.tokens;
  assert.deepEqual(
    listed.map((token: { name: string; scopes: string[]; bots: string[] }) => [
      token.name,
      token.scopes,
      token.bots,
    ]),
    [['curl', ['chat', 'read'], [h.bots.Alpha.bot.id]]],
  );
  assert.ok(!JSON.stringify(listed).includes(made.secret));
  assert.ok(listed[0].expires - listed[0].created === 30 * 86_400_000);
  const refused = async (input: Record<string, unknown>) =>
    await h.json(
      '/api/v1/tokens',
      { name: 'x', scopes: ['read'], bots: null, days: 7, ...input },
      h.owner,
    );
  const approve = await refused({ scopes: ['read', 'approve'] });
  assert.equal(approve.status, 400);
  assert.equal(approve.body.error.code, 'invalid_input');
  assert.match(approve.body.error.message, /cannot approve a card/);
  assert.equal((await refused({ days: 31 })).status, 400);
  const hourly = await h.make({ hours: 1, days: undefined });
  const hourlyRow = (await h.json('/api/v1/tokens', undefined, h.owner)).body.data.tokens.find(
    (token: { id: string }) => token.id === hourly.id,
  );
  assert.equal(hourlyRow.expires - hourlyRow.created, 3_600_000);
  assert.equal((await refused({ hours: 1, days: 7 })).status, 400);
  assert.equal((await refused({ hours: 25, days: undefined })).status, 400);
  assert.equal((await refused({ bots: ['no-such-bot'] })).status, 400);
  assert.equal(
    (await refused({ bots: ['*'] })).status,
    400,
    'the account-wide bot id is not a bot',
  );
  assert.equal(
    (
      await h.json(
        '/api/v1/tokens',
        { name: 'x', scopes: ['read'], bots: [h.bots.Alpha.bot.id], days: 7 },
        h.naledi,
      )
    ).status,
    400,
  );
});

test('a session six minutes old cannot make a token, and a sign-in again can', async (t) => {
  const h = await household(t);
  const old = new Date(Date.now() - 6 * 60_000);
  const column = h.sql.prepare('SELECT createdAt FROM session').get()!.createdAt;
  h.sql
    .prepare('UPDATE session SET createdAt=?')
    .run(typeof column === 'number' ? old.getTime() : old.toISOString());
  assert.equal((await h.json('/api/access', undefined, h.owner)).body.recentSignIn, false);
  const stale = await h.json(
    '/api/v1/tokens',
    { name: 'curl', scopes: ['read'], bots: null, days: 7 },
    h.owner,
  );
  assert.equal(stale.status, 403);
  assert.equal(stale.body.error.message, 'Sign in again to create a token.');
  const again = await h.request('/api/auth/sign-in/email', { email: ownerLogin, password }, {}, {});
  assert.equal(again.status, 200);
  const fresh = { cookie: cookies(again) };
  assert.equal((await h.json('/api/access', undefined, fresh)).body.recentSignIn, true);
  assert.equal(
    (await h.json('/api/v1/tokens', { name: 'curl', scopes: ['read'], bots: null, days: 7 }, fresh))
      .status,
    201,
  );
});

test('a token reaches /api/v1 only, never falls back to a cookie, and can never create, list or revoke a token', async (t) => {
  const h = await household(t);
  const token = await h.make({});
  assert.equal((await h.request('/api/v1/capabilities', undefined, token.auth)).status, 200);
  for (const [path, input] of [
    ['/api/state'],
    ['/api/v1/settings/connection'],
    ['/api/v1/tokens'],
    ['/api/v1/tokens', { name: 'x', scopes: ['read'], bots: null }],
    [`/api/v1/tokens/${token.id}/revoke`, {}],
    ['/api/access', undefined],
    ['/api/auth/passkey/list-user-passkeys'],
  ] as const) {
    assert.equal((await h.request(path, input, token.auth)).status, 403, path);
  }
  for (const auth of [
    { ...h.owner, authorization: 'Bearer nope' },
    { ...h.owner, authorization: 'Bearer brt_' + 'a'.repeat(43) },
    { ...h.owner, authorization: 'Basic abc' },
  ]) {
    const refused = await h.json('/api/v1/capabilities', undefined, auth);
    assert.equal(refused.status, 401);
    assert.equal(refused.body.error.code, 'auth_required');
  }
  assert.equal(
    (await h.request(`/api/v1/capabilities?access_token=${token.secret}`, undefined, {})).status,
    401,
    'not from the query string',
  );
  assert.equal(
    (await h.json('/api/v1/tokens', undefined, h.owner)).body.data.tokens.length,
    1,
    'the token survived all of that',
  );
});

test('scope intersection: a token reaches only the bots and scopes it names, and a chat token cannot decide a card', async (t) => {
  const h = await household(t);
  const { Alpha: a, Beta: b } = h.bots;
  const readAlpha = await h.make({ scopes: ['read'], bots: [a.bot.id] });
  const chatAlpha = await h.make({ scopes: ['chat'], bots: [a.bot.id] });
  const state = async (auth: Headers, chat?: string) =>
    h.json(`/api/v1/state${chat ? `?chat=${chat}` : ''}`, undefined, auth);
  assert.deepEqual(
    (await state(readAlpha.auth)).body.data.bots.map((bot: { name: string }) => bot.name),
    ['Alpha'],
  );
  assert.equal((await state(readAlpha.auth, a.chat.id)).status, 200);
  assert.equal((await state(readAlpha.auth, b.chat.id)).status, 404, 'another bot looks absent');
  assert.equal((await state(chatAlpha.auth)).status, 403, 'a chat token does not read state');
  const send = (auth: Headers, chat: string, operationId = randomUUID()) =>
    h.json(`/api/v1/chats/${chat}/messages`, { operationId, text: 'Hello there' }, auth);
  assert.equal((await send(readAlpha.auth, a.chat.id)).status, 403, 'a read token does not send');
  assert.equal(
    (await send(chatAlpha.auth, b.chat.id)).status,
    404,
    'a chat token for Alpha cannot send to Beta',
  );
  const own = randomUUID(),
    sent = await send(chatAlpha.auth, a.chat.id, own);
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  await h.idle(a.chat.id);
  assert.equal((await h.json(`/api/v1/operations/${own}`, undefined, chatAlpha.auth)).status, 200);
  const sessionOp = randomUUID();
  assert.equal((await send(h.owner, a.chat.id, sessionOp)).status, 202);
  await h.idle(a.chat.id);
  assert.equal(
    (await h.json(`/api/v1/operations/${sessionOp}`, undefined, chatAlpha.auth)).status,
    404,
    'not an operation of this token',
  );
  assert.equal(
    (await h.json(`/api/v1/operations/${sessionOp}`, undefined, readAlpha.auth)).status,
    200,
    "a read token reads its bot's receipts",
  );
  const approver = await h.make({});
  for (const auth of [chatAlpha.auth, readAlpha.auth, approver.auth]) {
    const decided = await h.json(
      '/api/v1/approvals/any/decision',
      { operationId: randomUUID(), fingerprint: 'x', decision: 'allow' },
      auth,
    );
    assert.equal(decided.status, 403);
  }
  const theirs = await h.make({}, h.naledi);
  assert.equal((await state(theirs.auth, a.chat.id)).status, 403);
});

test("a token sends as the token: its message is the person's message but not their own words, and a shared chat refuses it", async (t) => {
  const h = await household(t);
  const { Alpha: a } = h.bots;
  const token = await h.make({ name: 'my curl script' });
  const operationId = randomUUID();
  assert.equal(
    (
      await h.json(
        `/api/v1/chats/${a.chat.id}/messages`,
        { operationId, text: 'Read https://example.org/menu' },
        token.auth,
      )
    ).status,
    202,
  );
  await h.idle(a.chat.id);
  const root = h.runtime.store.latestRun(a.chat.id)!.rootRunId;
  assert.deepEqual(h.runtime.reminderRequests.words(root), {
    words: 'token',
    tokenName: 'my curl script',
  });
  assert.deepEqual(h.runtime.policy.given.ownerHosts(root), []);
  assert.equal(
    h.runtime.store.db.prepare("SELECT COUNT(*) AS n FROM run_origins WHERE words='token'").get()!
      .n,
    1,
  );
  assert.equal(
    (await h.json('/api/state?chat=' + a.chat.id, undefined, h.owner)).body.tokenRuns[0].name,
    'my curl script',
    'the sheet can name it',
  );
  const created = await h.json(
    '/api/groups',
    {
      name: 'House',
      people: [h.runtime.people().find((p) => p.name === 'Naledi')!.key],
      botIds: [a.bot.id],
      persistent: false,
      actionId: 'g1',
    },
    h.owner,
  );
  assert.ok(created.body.id, JSON.stringify(created.body));
  await h.json(
    '/api/groups/message',
    { groupId: created.body.id, content: '@Alpha Hello all', requestId: 'm1' },
    h.owner,
  );
  for (let i = 0; i < 200 && ![...h.runtime.groups.backingChats()].length; i++) await wait(20);
  const shared = [...h.runtime.groups.backingChats()][0];
  assert.ok(shared, 'the group has a backing chat');
  const refused = await h.json(
    `/api/v1/chats/${shared}/messages`,
    { operationId: randomUUID(), text: 'Hi' },
    token.auth,
  );
  assert.equal(refused.status, 403);
  assert.match(refused.body.error.message, /where someone else reads/);
});

test('revoking: the next call says so, an expired token is refused, and an open event stream closes within a second', async (t) => {
  const h = await household(t);
  const token = await h.make({}),
    other = await h.make({}),
    soon = await h.make({});
  const stream = await h.request('/api/v1/events', undefined, token.auth);
  assert.equal(stream.status, 200);
  const closed = readerOf(stream);
  await wait(100);
  assert.equal(
    (await h.json(`/api/v1/tokens/${token.id}/revoke`, {}, h.owner)).body.data.revoked,
    true,
  );
  assert.ok((await closed) < 1000, 'the stream closed at once: the ping is a minute away');
  const revoked = await h.json('/api/v1/capabilities', undefined, token.auth);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.error.message, 'This token was revoked');
  assert.equal(
    (await h.request('/api/v1/capabilities', undefined, other.auth)).status,
    200,
    'another token is untouched',
  );
  h.sql.prepare('UPDATE personal_token SET expires=? WHERE id=?').run(Date.now() - 1000, soon.id);
  const expired = await h.json('/api/v1/capabilities', undefined, soon.auth);
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.message, 'This token expired');
  assert.equal(
    (await h.json(`/api/v1/tokens/${other.id}/revoke`, {}, h.naledi)).body.data.revoked,
    false,
  );
  assert.equal((await h.request('/api/v1/capabilities', undefined, other.auth)).status, 200);
});

test('a token narrowed to bots sees events that name its bots, and none that name no bot or chat', async (t) => {
  const h = await household(t);
  const { Alpha: a, Beta: b } = h.bots;
  const narrow = await h.make({ scopes: ['read'], bots: [a.bot.id] }),
    wide = await h.make({ scopes: ['read'] });
  const seen = async (auth: Headers) => {
    const response = await h.request('/api/v1/events', undefined, auth),
      text: string[] = [];
    readerOf(response, (chunk) => text.push(chunk)).catch(() => {});
    await wait(100);
    h.runtime.events.publish('chat.updated', { chatId: a.chat.id });
    h.runtime.events.publish('chat.updated', { chatId: b.chat.id });
    h.runtime.events.publish('settings.changed', {});
    await wait(200);
    response.body!.cancel().catch(() => {});
    return text
      .join('')
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)).resources);
  };
  const narrowed = await seen(narrow.auth);
  assert.ok(
    narrowed.some((r) => r.chatId === a.chat.id),
    "its own bot's chat event arrives",
  );
  assert.ok(
    narrowed.every((r) => r.chatId === a.chat.id || r.botId === a.bot.id),
    'nothing about Beta, and nothing that names no bot or chat',
  );
  const all = await seen(wide.auth);
  assert.ok(
    all.some((r) => r.chatId === b.chat.id) && all.some((r) => Object.keys(r).length === 0),
    'a token for every bot sees them all',
  );
});

function watching(h: Awaited<ReturnType<typeof household>>) {
  const real = h.access.identity.bind(h.access),
    state: { calls: number; at: number; only: string | null; fire: () => Promise<void> } = {
      calls: 0,
      at: Infinity,
      only: null,
      fire: async () => {},
    };
  h.access.identity = async (headers) => {
    const found = await real(headers);
    if (!state.only || (headers as Headers).authorization === state.only) {
      if (++state.calls === state.at) await state.fire();
    }
    return found;
  };
  return state;
}

test('the conversation operations reach only the bots a token names, and a read token cannot write', async (t) => {
  const h = await household(t);
  const { Alpha: a, Beta: b } = h.bots;
  const chatAlpha = await h.make({ scopes: ['chat'], bots: [a.bot.id] });
  const readAlpha = await h.make({ scopes: ['read'], bots: [a.bot.id] });
  const upload = (auth: Headers, chatId: string, id = randomUUID(), body = 'hello from a file') =>
    fetch(`${h.url}/api/v1/chats/${chatId}/attachments?operationId=${id}&name=notes.txt`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin, ...auth },
      body,
    }).then(async (r) => ({ status: r.status, id }));
  const files = { a: await upload(h.owner, a.chat.id), b: await upload(h.owner, b.chat.id) };
  assert.deepEqual([files.a.status, files.b.status], [201, 201]);
  const get = (auth: Headers, path: string) => h.json(path, undefined, auth);
  const download = (auth: Headers, file: { id: string }) =>
    fetch(`${h.url}/api/v1/resources/${encodeURIComponent(`attachment:${file.id}`)}/content`, {
      headers: auth,
    });

  assert.equal((await h.json('/api/v1/desks', { botId: a.bot.id }, chatAlpha.auth)).status, 201);
  const otherDesk = await h.json('/api/v1/desks', { botId: b.bot.id }, chatAlpha.auth);
  assert.equal(otherDesk.status, 404);
  assert.equal(otherDesk.body.error.message, 'Bot not found.');
  assert.equal(
    (await h.json('/api/v1/desks', { botId: a.bot.id }, readAlpha.auth)).status,
    403,
    'a read token never creates a desk',
  );
  assert.equal((await get(readAlpha.auth, `/api/v1/chats/${a.chat.id}/transcript`)).status, 200);
  assert.equal((await get(readAlpha.auth, `/api/v1/chats/${b.chat.id}/transcript`)).status, 404);
  assert.equal(
    (await get(chatAlpha.auth, `/api/v1/chats/${a.chat.id}/transcript`)).status,
    403,
    'a chat token does not read',
  );
  assert.deepEqual(
    [
      (await download(readAlpha.auth, files.a)).status,
      (await download(readAlpha.auth, files.b)).status,
    ],
    [200, 404],
  );
  assert.equal(await (await download(readAlpha.auth, files.a)).text(), 'hello from a file');
  assert.equal((await download(chatAlpha.auth, files.a)).status, 403);
  assert.equal((await upload(readAlpha.auth, a.chat.id)).status, 403);
  assert.equal(
    (
      await h.json(
        `/api/v1/chats/${a.chat.id}/attachments/${files.a.id}/delete`,
        {},
        readAlpha.auth,
      )
    ).status,
    403,
  );
  assert.equal((await upload(chatAlpha.auth, b.chat.id)).status, 404);
  assert.equal(
    (
      await h.json(
        `/api/v1/chats/${b.chat.id}/attachments/${files.b.id}/delete`,
        {},
        chatAlpha.auth,
      )
    ).status,
    404,
  );
  assert.equal((await upload(chatAlpha.auth, a.chat.id)).status, 201);
  assert.equal(
    (
      await h.json(
        `/api/v1/chats/${a.chat.id}/attachments/${files.a.id}/delete`,
        {},
        chatAlpha.auth,
      )
    ).status,
    200,
  );
});

test('a download stops at the next chunk once its token is revoked', async (t) => {
  const h = await household(t);
  const token = await h.make({ scopes: ['read'] });
  const body = 'a'.repeat(256 * 1024);
  const id = randomUUID();
  const stored = await fetch(
    `${h.url}/api/v1/chats/${h.bots.Alpha.chat.id}/attachments?operationId=${id}&name=big.txt`,
    { method: 'POST', headers: { 'content-type': 'text/plain', origin, ...h.owner }, body },
  );
  assert.equal(stored.status, 201);
  const path = `/api/v1/resources/${encodeURIComponent(`attachment:${id}`)}/content`;
  const whole = await viaV1(h.url, path, { headers: token.auth });
  assert.equal((await whole.arrayBuffer()).byteLength, body.length);
  const chunks: number[] = [];
  const subarray = Buffer.prototype.subarray;
  t.mock.method(
    Buffer.prototype,
    'subarray',
    function (this: Buffer, ...range: Parameters<typeof subarray>) {
      const part = subarray.apply(this, range);
      if (this.length === body.length && part.length < body.length) chunks.push(part.length);
      return part;
    },
  );
  const identity = h.access.identity.bind(h.access);
  let revoked = false;
  h.access.identity = async (headers) => {
    if (
      !revoked &&
      chunks.length === 2 &&
      (headers as Headers).authorization === token.auth.authorization
    ) {
      revoked = true;
      h.sql.prepare('UPDATE personal_token SET revoked=? WHERE id=?').run(Date.now(), token.id);
    }
    return identity(headers);
  };
  const cut = await fetch(h.url + path, { headers: token.auth });
  await assert.rejects(
    cut.arrayBuffer(),
    /terminated|aborted|closed|fetch failed/i,
    'the body ended in an error, not a short success',
  );
  assert.equal(revoked, true);
  assert.equal(chunks.length, 2, 'no chunk left the store after the revoke');
  assert.equal(
    (await h.request(path, undefined, token.auth)).status,
    401,
    'and the token is refused afterwards',
  );
});

test(
  'a revoke that lands after the token was read and before its stream was registered still closes the stream',
  { timeout: 10_000 },
  async (t) => {
    const h = await household(t);
    const token = await h.make({ scopes: ['read'] });
    const watch = watching(h);
    Object.assign(watch, {
      only: token.auth.authorization,
      at: 1,
      fire: () => h.json(`/api/v1/tokens/${token.id}/revoke`, {}, h.owner),
    });
    const stream = await h.json('/api/v1/events', undefined, token.auth);
    assert.equal(stream.status, 401);
    assert.equal(stream.body.error.message, 'This token was revoked');
  },
);

test(
  "signing out, or a password change that revokes other sessions, closes that session's event streams at once",
  { timeout: 15_000 },
  async (t) => {
    const h = await household(t);
    const signIn = async () => ({
      cookie: cookies(
        await h.request('/api/auth/sign-in/email', { email: ownerLogin, password }, {}, {}),
      ),
    });
    const streams = async (auth: Headers) => {
      const open: Promise<number>[] = [];
      for (const path of ['/api/v1/events']) {
        const response = await h.request(path, undefined, auth);
        assert.equal(response.status, 200);
        open.push(readerOf(response));
      }
      return open;
    };
    const closedAtOnce = async (open: Promise<number>[]) => {
      let timer: NodeJS.Timeout | undefined;
      try {
        const ended = await Promise.race([
          Promise.all(open).then(() => true),
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), 1000);
          }),
        ]);
        assert.equal(
          ended,
          true,
          'revoked streams close within a second after the response; the ping is a minute away',
        );
      } finally {
        clearTimeout(timer);
      }
    };
    const tabbed = await signIn(),
      other = await signIn();
    const [signedOut, untouched] = [await streams(tabbed), await streams(other)];
    await wait(100);
    assert.equal((await h.request('/api/auth/sign-out', {}, tabbed)).status, 200);
    await closedAtOnce(signedOut);
    assert.equal(
      await Promise.race([Promise.all(untouched), wait(1100).then(() => 'open')]),
      'open',
      'another session keeps its streams beyond the revocation deadline',
    );
    const changed = await h.request(
      '/api/auth/change-password',
      { currentPassword: password, newPassword: password + '-new', revokeOtherSessions: true },
      other,
    );
    assert.equal(changed.status, 200);
    await closedAtOnce(untouched);
    assert.equal(
      (await h.request('/api/v1/events', undefined, { cookie: cookies(changed) })).status,
      200,
    );
  },
);
