import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Runtime, RuntimeOptions } from '../../server/runtime/compose.ts';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string };
type Household = Awaited<ReturnType<typeof household>>;
type CloudProvider = NonNullable<RuntimeOptions['cloudProvider']>;
type Info = { id: string; state: string; labels: Record<string, string> | undefined };
type Leased = Extract<Awaited<ReturnType<Runtime['cloud']['acquire']>>, { status: 'leased' }>;

const origin = 'http://localhost:4330';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(t: TestContext, runtimeOptions: RuntimeOptions = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-bots-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    ...runtimeOptions,
  });
  const accessPath = join(dir, 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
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
  const token = async (input: { scopes?: string[]; bots?: string[] | null }) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string, auth: Headers = owner) =>
    (await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth })).body
      .data;
  return { call, owner, naledi, token, make, runtime, url };
}

const desk = async (h: Household, bot: { id: string }, auth: Headers = h.owner) =>
  (await h.call('/api/v1/desks', { json: { botId: bot.id }, auth })).body.data.chatId;
const enrol = async (h: Household, name = 'Studio', auth: Headers = h.owner) => {
  const made = await h.call('/api/v1/computers/enrollments', {
    json: { capabilities: [], botIds: ['*'], access: 'ask' },
    auth,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { ...made.body.data, ...h.runtime.execution.enroll({ code: made.body.data.code, name }) };
};

test('a session pairs a computer, sets what it may run and revokes it; the account that did not pair it can change none of that', async (t) => {
  const h = await household(t);
  const mine = await enrol(h);
  assert.equal(
    h.runtime.execution.access.account(mine.workerId),
    'owner',
    'the signed-in account owns the computer it paired',
  );
  assert.equal(h.runtime.execution.access.level(mine.workerId), 'ask');
  assert.match(mine.server, /^https?:\/\//, 'the answer names the address computers connect to');

  const set = (access: string) =>
    h.call(`/api/v1/computers/${mine.workerId}/access`, { json: { access }, auth: h.owner });
  assert.equal((await set('full')).body.data.changed, true);
  assert.equal(h.runtime.execution.access.level(mine.workerId), 'full');
  assert.equal((await set('everything')).status, 400, 'a level that is not one is refused');
  assert.equal(
    (
      await h.call(`/api/v1/computers/${mine.workerId}/access`, {
        json: { access: 'off', extra: 1 },
        auth: h.owner,
      })
    ).status,
    400,
    'a field the operation does not take is refused',
  );
  const stale = await h.call(`/api/v1/computers/${mine.workerId}/tools`, {
    json: { tools: [], expectedRevision: 99 },
    auth: h.owner,
  });
  assert.equal(stale.status, 409, 'tools changed elsewhere refuse');
  assert.match(stale.body.error.message, /tools changed/);
  assert.equal(
    (
      await h.call(`/api/v1/computers/${mine.workerId}/tools/undo`, {
        json: { id: 12345 },
        auth: h.owner,
      })
    ).status,
    404,
  );
  const paired = await h.call('/api/v1/computers/enrollments', {
    json: { capabilities: ['tool:gog', 'auth:gog'], botIds: ['*'], access: 'ask' },
    auth: h.owner,
  });
  const gog = h.runtime.execution.enroll({ code: paired.body.data.code, name: 'Gog Mac' });
  const off = await h.call(`/api/v1/computers/${gog.workerId}/tools`, {
    json: { tools: [], expectedRevision: 0 },
    auth: h.owner,
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.data.changed, true);
  assert.equal(typeof off.body.data.id, 'number');
  assert.equal(
    (
      await h.call(`/api/v1/computers/${gog.workerId}/tools/undo`, {
        json: { id: off.body.data.id },
        auth: h.owner,
      })
    ).body.data.changed,
    true,
  );

  for (const [path, json] of [
    [`/api/v1/computers/${mine.workerId}/access`, { access: 'off' }],
    [`/api/v1/computers/${mine.workerId}/revoke`, {}],
    [`/api/v1/computers/${mine.workerId}/tools`, { tools: [], expectedRevision: 0 }],
    [`/api/v1/computers/${mine.workerId}/tools/undo`, { id: 1 }],
  ] satisfies [string, unknown][]) {
    const refused = await h.call(path, { json, auth: h.naledi });
    assert.equal(refused.status, 403, path);
    assert.match(refused.body.error.message, /account that added this computer/);
  }
  assert.equal(h.runtime.execution.access.level(mine.workerId), 'full', 'nothing changed');
  const theirs = await enrol(h, 'Partner Mac', h.naledi);
  assert.equal(
    (
      await h.call(`/api/v1/computers/${theirs.workerId}/access`, {
        json: { access: 'off' },
        auth: h.owner,
      })
    ).status,
    403,
    'the owner cannot change a partner’s computer either',
  );
  assert.equal(
    (
      await h.call(`/api/v1/computers/${theirs.workerId}/access`, {
        json: { access: 'full' },
        auth: h.naledi,
      })
    ).status,
    200,
  );
  const alpha = await h.make('Alpha');
  assert.equal(
    (
      await h.call('/api/v1/computers/enrollments', {
        json: { capabilities: [], botIds: [alpha.id], access: 'ask' },
        auth: h.naledi,
      })
    ).status,
    404,
    'a bot the account cannot see reads as absent',
  );

  assert.equal(
    (await h.call(`/api/v1/computers/${mine.workerId}/revoke`, { json: {}, auth: h.owner })).body
      .data.revoked,
    true,
  );
  assert.ok(
    h.runtime.execution.workers().find((w) => w.id === mine.workerId)!.revoked,
    'the computer is revoked',
  );
});

test('a session runs a job in its own chat, reads its progress, stops it and starts a native session clean; another account sees none of it', async (t) => {
  const h = await household(t);
  const bot = await h.make('Alpha'),
    chatId = await desk(h, bot);
  const requestId = randomUUID();
  const job = { kind: 'command', workspaceId: 'scratch', command: 'status', args: [] };
  const submitted = await h.call(`/api/v1/chats/${chatId}/jobs`, {
    json: { requestId, job },
    auth: h.owner,
  });
  assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
  const jobId = submitted.body.data.id;
  const again = await h.call(`/api/v1/chats/${chatId}/jobs`, {
    json: { requestId, job },
    auth: h.owner,
  });
  assert.equal(again.body.data.id, jobId, 'the same request id returns the same job');
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/jobs`, {
        json: { requestId: randomUUID(), job: { kind: 'connector' } },
        auth: h.owner,
      })
    ).status,
    400,
    'a Google read does not run as a job',
  );

  const events = (await h.call(`/api/v1/jobs/${jobId}/events?after=0`, { auth: h.owner })).body.data
    .events;
  assert.ok(
    events.length > 0 &&
      events.every(
        (e: { id: unknown; kind: unknown }) =>
          typeof e.id === 'number' && typeof e.kind === 'string',
      ),
    'a job has begun',
  );
  assert.deepEqual(
    (await h.call(`/api/v1/jobs/${jobId}/events?after=${events.at(-1).id}`, { auth: h.owner })).body
      .data.events,
    [],
    'the cursor returns only what is new',
  );
  assert.equal(
    (await h.call(`/api/v1/jobs/${jobId}/events?after=-1`, { auth: h.owner })).status,
    400,
  );
  assert.equal((await h.call('/api/v1/jobs/nope/events', { auth: h.owner })).status, 404);

  assert.equal(
    (await h.call(`/api/v1/jobs/${jobId}/events`, { auth: h.naledi })).status,
    404,
    'another account’s job reads as absent',
  );
  assert.equal(
    (await h.call(`/api/v1/jobs/${jobId}/cancel`, { json: {}, auth: h.naledi })).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/jobs`, {
        json: { requestId: randomUUID(), job },
        auth: h.naledi,
      })
    ).status,
    404,
  );

  const cancelled = await h.call(`/api/v1/jobs/${jobId}/cancel`, { json: {}, auth: h.owner });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');

  const reset = (path: unknown) =>
    h.call(`/api/v1/chats/${chatId}/native-sessions/reset`, { json: path, auth: h.owner });
  assert.equal(
    (await reset({ engine: 'codex', workspaceId: 'scratch', confirmed: true })).body.data.reset,
    true,
  );
  assert.equal(
    (await reset({ engine: 'codex', workspaceId: 'scratch', confirmed: false })).status,
    400,
    'a fresh session needs the person’s confirmation',
  );
  assert.equal(
    (await reset({ engine: 'vim', workspaceId: 'scratch', confirmed: true })).status,
    400,
  );
});

test('a session reads a bot computer that is off, bounds its network, stops it and clears it once; only the bot’s owner may', async (t) => {
  const h = await household(t);
  const bot = await h.make('Alpha'),
    chatId = await desk(h, bot);
  const lease = await h.call(`/api/v1/chats/${chatId}/bot-computer/acquire`, {
    json: { requestId: randomUUID() },
    auth: h.owner,
  });
  assert.equal(lease.status, 200, JSON.stringify(lease.body));
  assert.equal(
    typeof lease.body.data.status,
    'string',
    'the lease says where it stands, including that computers are off here',
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/bot-computer/actions`, {
        json: { jobId: 'none', action: { type: 'screenshot' } },
        auth: h.owner,
      })
    ).status,
    400,
    'an action on no lease is refused',
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/bot-computer/release`, {
        json: { jobId: 'none', status: 'cancelled' },
        auth: h.owner,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/bot-computer/acquire`, {
        json: { requestId: randomUUID() },
        auth: h.naledi,
      })
    ).status,
    404,
    'another account’s chat reads as absent',
  );

  const range = (json: unknown) =>
    h.call(`/api/v1/bots/${bot.id}/computer/private-range`, { json, auth: h.owner });
  assert.equal(
    (
      await range({
        cidr: '192.168.1.0/24',
        reason: 'Back up the NAS',
        expiresAt: Date.now() + 86_400_000,
      })
    ).status,
    200,
  );
  assert.equal(
    (await range({ cidr: '192.168.1.0/24', reason: '', expiresAt: 1 })).status,
    400,
    'a range needs a reason and an end date',
  );
  const before = h.runtime.cloud.privateRanges.live(bot.id);
  assert.equal(before?.cidr, '192.168.1.0/24');
  for (const path of ['stop', 'private-range']) {
    const refused = await h.call(`/api/v1/bots/${bot.id}/computer/${path}`, {
      json: path === 'stop' ? {} : { remove: true },
      auth: h.naledi,
    });
    assert.equal(refused.status, 404, path);
  }
  assert.deepEqual(h.runtime.cloud.privateRanges.live(bot.id), before);
  assert.equal((await range({ remove: true })).status, 200);
  assert.equal(h.runtime.cloud.privateRanges.live(bot.id), null);
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}/computer/stop`, { json: {}, auth: h.owner })).status,
    200,
  );
  const clear = (json: unknown, auth: Headers = h.owner) =>
    h.call(`/api/v1/bots/${bot.id}/computer/clear`, { json, auth });
  const operationId = randomUUID();
  assert.equal((await clear({ operationId, confirmed: false })).status, 400);
  assert.equal((await clear({ confirmed: true })).status, 400);
  assert.equal((await clear({ operationId, confirmed: true, extra: true })).status, 400);
  assert.equal((await clear({ operationId, confirmed: true }, {})).status, 401);
  assert.equal((await clear({ operationId, confirmed: true }, h.naledi)).status, 404);
  h.runtime.cloud.manager.provider.removeHome = async () => {
    throw new Error('No fixture home exists.');
  };
  const clears = () => h.runtime.cloud.manager.data.homeClears.length;
  const cleared = await clear({ operationId, confirmed: true });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  const { message, ...outcome } = cleared.body.data;
  assert.deepEqual(outcome, { operationId, botId: bot.id, status: 'cleared', pendingHosts: 0 });
  assert.match(message, /chats and Library copies stay/);
  assert.equal(clears(), 1);
  assert.deepEqual((await clear({ operationId, confirmed: true })).body.data, cleared.body.data);
  assert.equal(clears(), 1, 'a replay clears nothing again');
});

test('a read token reads a job’s progress and a chat token stops one, each only for the bots it names; no token reaches the rest', async (t) => {
  const h = await household(t);
  const alpha = await h.make('Alpha'),
    beta = await h.make('Beta');
  const [alphaChat, betaChat] = [await desk(h, alpha), await desk(h, beta)];
  const submit = async (chatId: string) =>
    (
      await h.call(`/api/v1/chats/${chatId}/jobs`, {
        json: {
          requestId: randomUUID(),
          job: { kind: 'command', workspaceId: 'scratch', command: 'status', args: [] },
        },
        auth: h.owner,
      })
    ).body.data.id;
  const [alphaJob, betaJob] = [await submit(alphaChat), await submit(betaChat)];

  const readAll = await h.token({ scopes: ['read'] }),
    readAlpha = await h.token({ scopes: ['read'], bots: [alpha.id] });
  assert.equal((await h.call(`/api/v1/jobs/${alphaJob}/events`, { auth: readAll })).status, 200);
  assert.equal((await h.call(`/api/v1/jobs/${betaJob}/events`, { auth: readAll })).status, 200);
  assert.equal((await h.call(`/api/v1/jobs/${alphaJob}/events`, { auth: readAlpha })).status, 200);
  assert.equal(
    (await h.call(`/api/v1/jobs/${betaJob}/events`, { auth: readAlpha })).status,
    404,
    'a token narrowed to Alpha gets 404 for Beta’s job',
  );
  assert.equal(
    (await h.call(`/api/v1/jobs/${alphaJob}/cancel`, { json: {}, auth: readAll })).status,
    403,
    'a read token does not stop a job',
  );

  const chatAlpha = await h.token({ scopes: ['chat'], bots: [alpha.id] });
  assert.equal(
    (await h.call(`/api/v1/jobs/${betaJob}/cancel`, { json: {}, auth: chatAlpha })).status,
    404,
  );
  assert.equal(
    (await h.call(`/api/v1/jobs/${alphaJob}/cancel`, { json: {}, auth: chatAlpha })).status,
    200,
  );
  assert.equal(
    (await h.call(`/api/v1/jobs/${alphaJob}/events`, { auth: chatAlpha })).status,
    403,
    'a chat token does not read progress',
  );

  const wide = await h.token({ scopes: ['read', 'chat'] });
  const chat = `/api/v1/chats/${alphaChat}`;
  const session: [string, string, unknown][] = [
    ['POST', '/api/v1/computers/enrollments', { capabilities: [], botIds: ['*'] }],
    ['POST', '/api/v1/computers/w/revoke', {}],
    ['POST', '/api/v1/computers/w/access', { access: 'full' }],
    ['POST', '/api/v1/computers/w/tools', { tools: [], expectedRevision: 0 }],
    ['POST', '/api/v1/computers/w/tools/undo', { id: 1 }],
    ['POST', `${chat}/jobs`, { requestId: 'r', job: { kind: 'command' } }],
    [
      'POST',
      `${chat}/native-sessions/reset`,
      { engine: 'codex', workspaceId: 'w', confirmed: true },
    ],
    ['POST', `${chat}/bot-computer/acquire`, { requestId: 'r' }],
    ['POST', `${chat}/bot-computer/actions`, { jobId: 'j', action: { type: 'screenshot' } }],
    ['POST', `${chat}/bot-computer/release`, { jobId: 'j' }],
    ['POST', `${chat}/bot-computer/takeover`, { jobId: 'j' }],
    ['POST', `${chat}/bot-computer/handback`, { jobId: 'j' }],
    ['POST', `/api/v1/bots/${alpha.id}/computer/stop`, {}],
    ['POST', `/api/v1/bots/${alpha.id}/computer/private-range`, { remove: true }],
    ['GET', `/api/v1/bots/${alpha.id}/computer/still`, undefined],
    ['GET', `/api/v1/bots/${alpha.id}/computer/actions`, undefined],
    [
      'POST',
      `/api/v1/bots/${alpha.id}/computer/clear`,
      { operationId: randomUUID(), confirmed: true },
    ],
  ];
  for (const [method, path, json] of session) {
    const refused = await h.call(path, { json, auth: wide, method });
    assert.equal(refused.status, 403, `${path} ${JSON.stringify(refused.body)}`);
  }
});

test('the owner sees the last frame a bot’s computer showed; another account gets 404 and no token reaches it', async (t) => {
  const states = new Map<string | null, Info>();
  const provider = {
    async list() {
      return [...states.values()];
    },
    async create(options: { labels?: Record<string, string> }) {
      const info = { id: 'vm-1', state: 'running', labels: options.labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id: string | null) {
      return states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id: string | null) {
      return states.get(id);
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act() {
      return {
        ok: true,
        op: 'read',
        url: 'https://example.com/',
        title: 'Example',
        text: 'hi',
        frame: { mimeType: 'image/jpeg', data: frame.toString('base64') },
      };
    },
  } as unknown as CloudProvider;
  const frame = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
  const h = await household(t, {
    cloudProvider: provider,
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: [],
    },
  });
  const bot = await h.make('Alpha'),
    chatId = await desk(h, bot);
  const path = `/api/v1/bots/${bot.id}/computer/still`;
  const raw = (auth: Headers, p = path) => fetch(h.url + p, { headers: auth });
  assert.equal((await raw(h.owner)).status, 404, 'a computer that has shown nothing has no still');

  const lease = (await h.runtime.cloud.acquire({ chatId, requestId: randomUUID() })) as Leased;
  await h.runtime.cloud.act({ chatId, jobId: lease.jobId, action: { type: 'browse', op: 'read' } });
  const shown = await raw(h.owner);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get('content-type'), 'image/jpeg');
  assert.equal(shown.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), frame);

  assert.equal(
    (await raw(h.naledi)).status,
    404,
    'an account that cannot see the bot reads it as absent',
  );
  assert.equal(
    (await raw(await h.token({ scopes: ['read', 'chat'] }))).status,
    403,
    'a screen is never reachable by a token',
  );
  assert.equal((await raw(h.owner, `${path}?x=1`)).status, 400, 'a query is refused');

  const actions = `/api/v1/bots/${bot.id}/computer/actions`;
  const listed = await h.call(`${actions}?limit=5`, { auth: h.owner, method: 'GET' });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.deepEqual(
    listed.body.data.actions.map((row: { op: string; outcome: string }) => [row.op, row.outcome]),
    [['browse.read', 'ok']],
  );
  assert.equal(
    (await h.call(actions, { auth: h.naledi, method: 'GET' })).status,
    404,
    'an account that cannot see the bot reads it as absent',
  );
  assert.equal(
    (await h.call(actions, { auth: await h.token({ scopes: ['read', 'chat'] }), method: 'GET' }))
      .status,
    403,
  );
  assert.equal((await h.call(`${actions}?limit=0`, { auth: h.owner, method: 'GET' })).status, 400);
  const person = (await h.call('/api/v1/workspace', { auth: h.naledi })).body.data.people.find(
    (value: { you: boolean }) => value.you,
  ).key;
  const share = await h.call(`/api/v1/bots/${bot.id}/share`, {
    json: { person, shared: true, operationId: randomUUID() },
    auth: h.owner,
  });
  assert.equal(share.status, 200, JSON.stringify(share.body));
  assert.equal((await h.call(`/api/v1/bots/${bot.id}`, { auth: h.naledi })).status, 200);
  assert.equal(
    (await raw(h.naledi)).status,
    403,
    'sharing a bot does not share screenshots from its computer',
  );
  assert.equal(
    (await h.call(actions, { auth: h.naledi, method: 'GET' })).status,
    403,
    'sharing a bot does not share what its computer did',
  );
});

test('taking over in place contains the computer first, then fences the bot, lets the person act and hands back; a host that cannot contain refuses and changes nothing (D-840, D-1091)', async (t) => {
  const states = new Map<string | null, Info>(),
    acts: string[] = [],
    contained: (string | null)[] = [];
  let containment: 'ok' | 'fails' | 'old' = 'ok';
  const provider = {
    async list() {
      return [...states.values()];
    },
    async create(options: { labels?: Record<string, string> }) {
      const info = { id: 'vm-1', state: 'running', labels: options.labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id: string | null) {
      return states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id: string | null) {
      return states.get(id);
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act(_id: string | null, action: { type: string }) {
      acts.push(action.type);
      return { ok: true };
    },
    containsTakeover: () => containment !== 'old',
    async contain(id: string | null) {
      contained.push(id);
      if (containment === 'fails')
        throw Object.assign(new Error('survivors'), { code: 'containment_survivors' });
    },
  } as unknown as CloudProvider;
  const h = await household(t, {
    cloudProvider: provider,
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: [],
    },
  });
  const bot = await h.make('Alpha'),
    chatId = await desk(h, bot);
  const path = (verb: string) => `/api/v1/chats/${chatId}/bot-computer/${verb}`;
  const lease = (await h.runtime.cloud.acquire({ chatId, requestId: randomUUID() })) as Leased;
  assert.equal(lease.status, 'leased');
  const state = () => {
    const computer = h.runtime.cloud.manager
      .status()
      .computers.find((c) => c.lease?.jobId === lease.jobId);
    return {
      controller: computer?.controller,
      revision: computer?.controlRevision,
      job: h.runtime.cloud.status(chatId).jobs.find((j) => j.id === lease.jobId)?.state,
      rows: (
        h.runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM computer_audit WHERE event='computer_control'")
          .get() as { n: number }
      ).n,
    };
  };
  const before = { controller: 'bot', revision: 0, job: 'leased', rows: 0 };
  assert.deepEqual(state(), before);
  const take = (auth: Headers = h.owner) =>
    h.call(path('takeover'), { json: { jobId: lease.jobId, note: 'bank sign-in' }, auth });

  containment = 'old';
  const old = await take();
  assert.equal(old.status, 403);
  assert.equal(old.body.error.reason, 'takeover_update_required');
  assert.deepEqual([contained, state()], [[], before], 'a host without it is never asked');

  containment = 'fails';
  const failed = await take();
  assert.equal(failed.status, 403);
  assert.equal(failed.body.error.reason, 'takeover_not_contained');
  assert.match(failed.body.error.message, /could not stop everything the bot left running/);
  assert.deepEqual([contained.length, state()], [1, before], 'nothing is recorded as contained');

  containment = 'ok';
  assert.equal((await take(h.naledi)).status, 404, 'only the bot’s owner takes over');
  assert.equal((await h.call(path('takeover'), { json: { jobId: lease.jobId } })).status, 401);
  assert.equal(
    (
      await h.call(path('takeover'), {
        json: { jobId: lease.jobId },
        auth: await h.token({ scopes: ['read', 'chat'] }),
      })
    ).status,
    403,
    'a token is refused as session only',
  );
  assert.equal(contained.length, 1);

  const took = await take();
  assert.equal(took.status, 200, JSON.stringify(took.body));
  assert.deepEqual(took.body.data, { controller: 'person:owner', revision: 1 });
  assert.equal(contained.length, 2, 'the host contained the computer before control moved');
  assert.deepEqual(state(), {
    controller: 'person:owner',
    revision: 1,
    job: 'waiting_controller',
    rows: 1,
  });
  assert.equal(
    (await take()).status,
    200,
    'taking over again is the same control and contains nothing twice',
  );
  assert.equal(contained.length, 2);

  const refused = await h.runtime.cloud.act({
    chatId,
    jobId: lease.jobId,
    action: { type: 'click', x: 1, y: 1 },
  });
  assert.equal((refused as { error?: string }).error, 'controller_is_person');
  assert.deepEqual(acts, [], 'the bot’s step never reached the computer');

  const typed = await h.call(path('actions'), {
    json: { jobId: lease.jobId, action: { type: 'type', text: 'hello' } },
    auth: h.owner,
  });
  assert.equal(typed.status, 200, JSON.stringify(typed.body));
  assert.deepEqual(acts, ['type'], 'the person’s input reaches the same computer');

  assert.equal(
    (await h.call(path('handback'), { json: { jobId: lease.jobId }, auth: h.naledi })).status,
    404,
  );
  const back = await h.call(path('handback'), { json: { jobId: lease.jobId }, auth: h.owner });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.deepEqual(back.body.data, { controller: 'bot', revision: 2 });
  assert.deepEqual(state(), { controller: 'bot', revision: 2, job: 'leased', rows: 2 });
  assert.deepEqual(
    await h.runtime.cloud.act({
      chatId,
      jobId: lease.jobId,
      action: { type: 'click', x: 1, y: 1 },
    }),
    { ok: true },
  );
  assert.deepEqual(acts, ['type', 'click']);
  const person = await h.call(path('actions'), {
    json: { jobId: lease.jobId, action: { type: 'type', text: 'hello' } },
    auth: h.owner,
  });
  assert.equal(person.status, 400);
  assert.match(person.body.error.message, /Take over first/);
});

test('a computer reports its setup steps with the one-use code, and only the account that made the code reads them', async (t) => {
  const h = await household(t);
  const made = await h.call('/api/v1/computers/enrollments', {
    json: { capabilities: ['workspace:notes'], botIds: ['*'], access: 'ask' },
    auth: h.owner,
  });
  const { id, code } = made.body.data;
  assert.match(id, /^[0-9a-f]{16}$/);

  const step = (json: unknown) =>
    fetch(`${h.url}/api/worker/enroll/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(json),
    });
  const accepted = await step({ code, step: { id: 'helper', status: 'done' } });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { access: 'ask', capabilities: ['workspace:notes'] });
  assert.equal((await step({ code: 'wrong', step: { id: 'helper', status: 'done' } })).status, 400);
  assert.equal((await step({ code, step: { id: 'bogus', status: 'done' } })).status, 400);

  const read = await h.call(`/api/v1/computers/enrollments/${id}`, { auth: h.owner });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(read.body.data, {
    id,
    expires: made.body.data.expires,
    steps: [{ id: 'helper', status: 'done' }],
    workerId: null,
  });
  assert.equal(
    (await h.call(`/api/v1/computers/enrollments/${id}`, { auth: h.naledi })).status,
    404,
  );
  assert.equal(
    (await h.call(`/api/v1/computers/enrollments/${id}`, { auth: await h.token({}) })).status,
    403,
    'a token cannot read setup progress',
  );

  const worker = h.runtime.execution.enroll({ code, name: 'Studio' });
  const after = await h.call(`/api/v1/computers/enrollments/${id}`, { auth: h.owner });
  assert.equal(after.body.data.workerId, worker.workerId);
});

test('the install script carries the checksum of the helper it serves, and the helper holds the installer', async (t) => {
  const h = await household(t);
  const script = await fetch(`${h.url}/install/computer.sh`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type')!, /shellscript/);
  const text = await script.text();
  const archive = Buffer.from(await (await fetch(`${h.url}/install/helper.tgz`)).arrayBuffer());
  const { createHash } = await import('node:crypto');
  const sha = createHash('sha256').update(archive).digest('hex');
  assert.ok(text.includes(`SHA256='${sha}'`), 'the script names the served archive’s SHA-256');
  assert.match(text, /^#!\/bin\/sh/);
  assert.ok(text.includes('/install/helper.tgz'));
  const { spawnSync } = await import('node:child_process');
  const listed = spawnSync('tar', ['-tzf', '-'], { input: archive, encoding: 'utf8' });
  assert.match(listed.stdout, /^workers\/installer\/main\.ts$/m);
  assert.match(listed.stdout, /^workers\/agent\.mjs$/m);
  assert.match(listed.stdout, /^botroom-cli\.tgz$/m);
  const cli = await (await fetch(`${h.url}/install/cli.sh`)).text();
  assert.doesNotMatch(cli, /helper|worker|enroll|computer\.sh/);
  const bytes = Buffer.from(await (await fetch(`${h.url}/install/cli.tgz`)).arrayBuffer());
  assert.ok(cli.includes(createHash('sha256').update(bytes).digest('hex')));
  assert.deepEqual(
    spawnSync('tar', ['-tzf', '-'], { input: bytes, encoding: 'utf8' })
      .stdout.trim()
      .split('\n')
      .sort(),
    ['package/SKILL.md', 'package/botroom.mjs', 'package/package.json'],
  );
  const packed = spawnSync('tar', ['-xOzf', '-', 'botroom-cli.tgz'], {
    input: archive,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.deepEqual(packed.stdout, bytes);
});

test('a boundary check on a computer that is not connected is refused, and only its owner may ask', async (t) => {
  const h = await household(t);
  const mine = await enrol(h);
  const refused = await h.call(`/api/v1/computers/${mine.workerId}/boundary-check`, {
    json: {},
    auth: h.owner,
  });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error.message, /offline/);
  assert.equal(
    (
      await h.call(`/api/v1/computers/${mine.workerId}/boundary-check`, {
        json: {},
        auth: h.naledi,
      })
    ).status,
    403,
  );
});
