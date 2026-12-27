import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { ViewRelay } from '../../server/computers/index.ts';
import type { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { RawData } from 'ws';
import type { ComputerProvider } from '../../server/computers/index.ts';

type Auth = Record<string, string>;
type Received = Buffer | string;
type Connection =
  | { ws: WebSocket; got: Received[]; closed: Promise<number>; status?: undefined }
  | { status: number; ws?: undefined; got?: undefined; closed?: undefined };
type Host = {
  viewer: boolean;
  watch: boolean;
  modes: string[];
  assets: string[];
  tickets: string[];
  sockets: WebSocket[];
  received: Received[];
  worker: { workerId: string; token: string } | null;
  url: string;
};
type VmState = {
  id: string;
  state: string;
  labels: Record<string, string | undefined> | undefined;
};
type Leased = { status: string; jobId: string };

const origin = 'http://localhost:4331';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const PAGE = '<!doctype html><main>Hello</main><script src="client.js"></script>';

function connect(address: string, headers: Auth = {}) {
  return new Promise<Connection>((resolve) => {
    const ws = new WebSocket(address, { headers });
    const got: Received[] = [];
    ws.on('message', (data, binary) =>
      got.push(binary ? Buffer.from(data as Buffer) : data.toString()),
    );
    ws.on('unexpected-response', (_request, response) => resolve({ status: response.statusCode }));
    ws.on('error', () => {});
    const closed = once(ws as unknown as EventEmitter, 'close').then(([code]) => code);
    ws.on('open', () => resolve({ ws, got, closed }));
  });
}
const until = async (ready: () => unknown, what: string) => {
  const end = Date.now() + 5000;
  while (!ready()) {
    assert.ok(Date.now() < end, what);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-view-'));
  const host: Host = {
    viewer: true,
    watch: true,
    modes: [],
    assets: [],
    tickets: [],
    sockets: [],
    received: [],
    worker: null,
    url: '',
  };
  const states = new Map<string, VmState>();
  const provider = {
    persistentComputers: true,
    configured: () => true,
    async list() {
      return [...states.values()];
    },
    async create(options: { labels?: Record<string, string | undefined> }) {
      const info = { id: 'vm-1', state: 'running', labels: options.labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id: string) {
      return states.get(id);
    },
    async validate() {
      return { ready: true };
    },
    async setTimeout() {},
    async resume(id: string) {
      states.get(id)!.state = 'running';
      return states.get(id);
    },
    async pause(id: string) {
      states.get(id)!.state = 'paused';
    },
    async snapshot() {
      return { id: 'snap' };
    },
    async listSnapshots() {
      return [];
    },
    async act() {
      return { ok: true };
    },
    startsPersonDesktop: () => true,
    containsTakeover: () => true,
    async contain() {},
    viewHost: (_id: string, mode: string) =>
      host.viewer && (mode === 'control' || host.watch) ? host.worker!.workerId : null,
    async viewAsset(_id: string, mode: string, path: string) {
      host.modes.push(mode);
      host.assets.push(path);
      return {
        status: 200,
        contentType: path === '/' ? 'text/html; charset=utf-8' : 'application/octet-stream',
        body: Buffer.from(path === '/' ? PAGE : ''),
      };
    },
    async viewOpen(_id: string, mode: string, ticket: string) {
      host.modes.push(mode);
      host.tickets.push(ticket);
      const ws = new WebSocket(
        `${host.url.replace('http', 'ws')}/api/worker/view?workerId=${host.worker!.workerId}&ticket=${ticket}`,
        { headers: { authorization: `Bearer ${host.worker!.token}` } },
      );
      host.sockets.push(ws);
      ws.on('message', (data, binary) => {
        host.received.push(binary ? Buffer.from(data as Buffer) : data.toString());
        ws.send(
          (binary
            ? Buffer.concat([Buffer.from('echo:'), data as Buffer])
            : `echo:${data}`) as unknown as RawData,
          { binary },
        );
      });
      await once(ws as unknown as EventEmitter, 'open');
      ws.send(Buffer.from([0, 1, 2, 255]), { binary: true });
    },
  } as unknown as ComputerProvider;
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
    cloudProvider: provider,
    cloudConfig: { enabled: true, budgetMinutes: 600 },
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
  const url = (host.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  t.after(async () => {
    for (const ws of host.sockets) ws.terminate();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { code } = runtime.execution.createEnrollment({ capabilities: [], botIds: ['*'] });
  host.worker = runtime.execution.enroll({ code, name: 'Workbox' });
  const post = (path: string, json: unknown, auth: Auth) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, ...auth },
      body: JSON.stringify(json),
    });
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
        body: JSON.stringify({ name: 'Alex', password }),
      }),
    ),
  };
  const invite = await (
    await post('/api/access/invite', { email: 'naledi@example.test' }, owner)
  ).json();
  const naledi = {
    cookie: cookies(
      await post(
        '/api/access/register',
        { invite: new URL(invite.url).hash.slice(8), name: 'Naledi', password },
        {},
      ),
    ),
  };
  const token = {
    authorization: `Bearer ${(await (await post('/api/v1/tokens', { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7 }, owner)).json()).data.token}`,
  };
  const bot = (
    await (
      await post('/api/v1/bots', { name: 'Alpha', instructions: 'Alpha helps.' }, owner)
    ).json()
  ).data;
  const chatId = (await (await post('/api/v1/desks', { botId: bot.id }, owner)).json()).data.chatId;
  const page = `/api/v1/chats/${chatId}/bot-computer/view/`;
  const socket = (
    auth: Auth,
    jobId: string,
    mode: string,
    headers: Auth = { origin },
    extra: Record<string, string> = {},
  ) =>
    connect(
      `${url.replace('http', 'ws')}${page}ws?${new URLSearchParams({ jobId, mode, ...extra })}`,
      {
        ...headers,
        ...auth,
      },
    );
  return { runtime, access, host, url, owner, naledi, token, chatId, botId: bot.id, page, socket };
}

test('the viewer opens only for the bot’s owner, signed in, on a host that serves it: to watch the bot’s lease, to drive their own', async (t) => {
  const h = await household(t);
  const get = (auth: Auth, path = h.page) => fetch(h.url + path, { headers: auth });
  const viewOf = (jobId: string, account = 'owner') =>
    h.runtime.cloud.status(h.chatId, account).jobs.find((job) => job.id === jobId)!.view;
  const person = h.access.people().find((person) => person.name === 'Naledi')!.key;
  const refusals = async (jobId: string, mode: string) => {
    for (const path of [h.page, `${h.page}app`]) {
      assert.equal((await get({}, path)).status, 401);
      assert.equal((await get(h.token, path)).status, 403, 'a token never reaches a screen');
      assert.equal(
        (await get(h.naledi, path)).status,
        404,
        'a person the bot is shared with cannot see the owner’s conversation, so its screen reads as absent',
      );
    }
    assert.equal((await h.socket({}, jobId, mode)).status, 401);
    assert.equal((await h.socket(h.token, jobId, mode)).status, 403);
    assert.equal(
      (await h.socket(h.owner, jobId, mode, { origin: 'https://evil.example' })).status,
      403,
      'another site’s page cannot open it with the cookie',
    );
    assert.equal(
      (await h.socket(h.owner, jobId, mode, {})).status,
      403,
      'nor can a client that names no origin',
    );
    assert.equal(await (await h.socket(h.naledi, jobId, mode)).closed, 4403);
  };

  const none = await get(h.owner);
  assert.equal(none.status, 404);
  assert.equal((await none.json()).error.reason, 'no_person_session');

  const botLease = (await h.runtime.cloud.acquire({
    chatId: h.chatId,
    requestId: randomUUID(),
  })) as Leased;
  assert.equal(botLease.status, 'leased');
  assert.equal(viewOf(botLease.jobId), true, 'the web learns it can show the bot working');
  assert.equal(viewOf(botLease.jobId, person), undefined, 'and only its owner learns it');
  const watched = await get(h.owner);
  assert.equal(watched.status, 200);
  assert.match(await watched.text(), /<main>Hello<\/main>/);
  const shared = await fetch(h.url + `/api/v1/bots/${h.botId}/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...h.owner },
    body: JSON.stringify({ person, shared: true, operationId: randomUUID() }),
  });
  assert.equal(shared.status, 200);
  await refusals(botLease.jobId, 'watch');
  assert.deepEqual(
    h.host.modes,
    Array(5).fill('watch'),
    'the bot’s lease is asked of the worker read-only',
  );
  h.host.watch = false;
  const older = await get(h.owner);
  assert.equal(older.status, 403);
  assert.equal((await older.json()).error.reason, 'view_unavailable');
  assert.equal(viewOf(botLease.jobId), undefined);
  h.host.watch = true;
  await h.runtime.cloud.release({ chatId: h.chatId, jobId: botLease.jobId, status: 'completed' });

  const mine = (await h.runtime.cloud.acquire({
    chatId: h.chatId,
    requestId: randomUUID(),
    owner: true,
    account: 'owner',
  })) as Leased;
  assert.equal(mine.status, 'leased');
  assert.equal(viewOf(mine.jobId), true, 'the web learns it can show the screen live');
  const shown = await get(h.owner);
  assert.equal(shown.status, 200);
  const frameDocument = await shown.text();
  assert.match(frameDocument, /<main>Hello<\/main>/);
  assert.doesNotMatch(frameDocument, /<script src="client.js">/);
  assert.equal(shown.headers.get('content-type'), 'text/html; charset=utf-8');
  const csp = shown.headers.get('content-security-policy') ?? '';
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /sandbox allow-scripts$/);
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce && frameDocument.includes(`<script nonce="${nonce}">`));
  const app = await get(h.owner, `${h.page}app`);
  assert.equal(app.status, 200, 'the app reads the same viewer with its own session');
  const appDocument = await app.text();
  assert.match(appDocument, /<main>Hello<\/main>/);
  assert.match(appDocument, /messageHandlers/);
  assert.equal(app.headers.get('set-cookie'), null);
  assert.ok(
    !appDocument.includes(h.owner.cookie.split('=').slice(1).join('=')),
    'the session never enters the document the app shows',
  );
  const appPolicy = app.headers.get('content-security-policy') ?? '';
  assert.equal(
    appPolicy.replace(/'nonce-[^']+'/, ''),
    csp.replace(/'nonce-[^']+'/, ''),
    'the app’s viewer has no network and an opaque origin, as the web’s frame does',
  );
  assert.equal((await get(h.owner, `${h.page}client.js`)).status, 200);
  for (const path of ['screenshot', 'files', 'stats', 'audio.js', 'ws', '..%2Fscreenshot'])
    assert.equal((await get(h.owner, h.page + path)).status, 404, path);
  const assets = ['/', '/client.js', '/worker.js', '/inter.woff2', '/favicon.ico'];
  assert.deepEqual(
    h.host.assets,
    [...assets, ...assets, '/client.js'],
    'a path off the allowlist never reaches the computer and warm viewer opens reuse cached assets',
  );
  assert.deepEqual(h.host.modes, [...Array(5).fill('watch'), ...Array(6).fill('control')]);
  await refusals(mine.jobId, 'control');

  h.host.viewer = false;
  const old = await get(h.owner);
  assert.equal(old.status, 403);
  assert.equal((await old.json()).error.reason, 'view_unavailable');
  assert.equal(await (await h.socket(h.owner, mine.jobId, 'control')).closed, 4410);
  assert.equal(viewOf(mine.jobId), undefined);
  assert.deepEqual(h.host.tickets, [], 'no refused socket asked the worker for anything');
});

test(
  'a view relays frames both ways unchanged, holds its computer for one viewer, and closes both ends when the lease ends',
  { timeout: 20_000 },
  async (t) => {
    const h = await household(t);
    const mine = (await h.runtime.cloud.acquire({
      chatId: h.chatId,
      requestId: randomUUID(),
      owner: true,
      account: 'owner',
    })) as Leased;
    const view = await h.socket(h.owner, mine.jobId, 'control');
    assert.ok(view.ws);
    view.ws.send('hello');
    await until(() => view.got.length >= 2, 'the first frame and the echo arrived');
    assert.deepEqual(
      view.got.find(Buffer.isBuffer),
      Buffer.from([0, 1, 2, 255]),
      'binary stays binary',
    );
    assert.ok(
      view.got.includes('echo:hello'),
      'text sent before the worker’s end opened is held, then passed on',
    );
    view.ws.send(Buffer.from([9, 8]), { binary: true });
    await until(() => view.got.length === 3, 'the binary echo arrived');
    assert.deepEqual(view.got[2], Buffer.concat([Buffer.from('echo:'), Buffer.from([9, 8])]));
    assert.deepEqual(h.host.received, ['hello', Buffer.from([9, 8])]);

    assert.equal(
      await (
        await h.socket(h.owner, mine.jobId, 'control')
      ).closed,
      4409,
      'a second viewer is refused while the first is open',
    );

    const workerClosed = once(h.host.sockets[0] as unknown as EventEmitter, 'close');
    await h.runtime.cloud.release({
      chatId: h.chatId,
      jobId: mine.jobId,
      status: 'completed',
      owner: true,
      account: 'owner',
    });
    assert.equal(await view.closed, 4410, 'the end of the lease closes the viewer');
    await workerClosed;

    const botLease = (await h.runtime.cloud.acquire({
      chatId: h.chatId,
      requestId: randomUUID(),
    })) as Leased;
    assert.equal(botLease.status, 'leased');
    const watch = await h.socket(h.owner, botLease.jobId, 'watch');
    assert.ok(watch.ws);
    await until(() => watch.got.length >= 1, 'the bot’s screen arrived');
    assert.deepEqual(h.host.modes, ['control', 'watch']);
    await h.runtime.cloud.release({ chatId: h.chatId, jobId: botLease.jobId, status: 'completed' });
    assert.equal(await watch.closed, 4410, 'the end of the bot’s lease closes the watch');
  },
);

test('a worker’s end is accepted only with a live ticket made for that worker, once', async (t) => {
  let clock = 1_000;
  const relay = new ViewRelay({ now: () => clock, ticketMs: 15_000 });
  const opened: string[] = [];
  const target = {
    computerId: 'c1',
    jobId: 'j1',
    workerId: 'w1',
    mode: 'control' as const,
    current: () => true,
    asset: async () => {
      throw new Error('unused');
    },
    open: async (ticket: string) => {
      opened.push(ticket);
    },
  };
  const server = createServer();
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/browser')
      return relay.browser(req, socket, head, 'session-1', async () => target);
    if (
      !relay.worker(
        req,
        socket,
        head,
        url.searchParams.get('workerId')!,
        url.searchParams.get('ticket'),
      )
    )
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    relay.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const workerEnd = (ticket: string, workerId = 'w1') =>
    connect(`${base}/worker?workerId=${workerId}&ticket=${ticket}`);

  const browser = await connect(`${base}/browser`);
  await until(() => opened.length === 1, 'the worker was asked to open');
  const [ticket] = opened as [string];
  assert.match(ticket, /^[A-Za-z0-9_-]{43}$/, '32 random bytes as base64url');
  assert.equal((await workerEnd(ticket, 'w2')).status, 401, 'another worker cannot use it');
  assert.equal((await workerEnd('x'.repeat(43))).status, 401, 'nor can a ticket nobody made');
  const worker = await workerEnd(ticket);
  assert.ok(worker.ws, 'its own worker can, after another worker was refused');
  assert.equal((await workerEnd(ticket)).status, 401, 'once');
  browser.ws!.close();
  assert.equal(await worker.closed, 1000, 'closing the browser’s end closes the worker’s');

  const late = await connect(`${base}/browser`);
  await until(() => opened.length === 2, 'the worker was asked again');
  clock += 15_000;
  assert.equal((await workerEnd(opened[1]!)).status, 401, 'a stale ticket is refused');
  late.ws!.close();
});

test('a late open rejection after the worker attached does not close the live viewer', async (t) => {
  const relay = new ViewRelay({ ticketMs: 15_000 });
  let failOpen!: (error: Error) => void;
  const opened: string[] = [];
  const target = {
    computerId: 'c-late',
    jobId: 'j-late',
    workerId: 'w1',
    mode: 'control' as const,
    current: () => true,
    asset: async () => {
      throw new Error('unused');
    },
    open: (ticket: string) =>
      new Promise<void>((_resolve, reject) => {
        opened.push(ticket);
        failOpen = reject;
      }),
  };
  const server = createServer();
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/browser')
      return relay.browser(req, socket, head, 'session-late', async () => target);
    if (
      !relay.worker(
        req,
        socket,
        head,
        url.searchParams.get('workerId')!,
        url.searchParams.get('ticket'),
      )
    )
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    relay.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const browser = await connect(`${base}/browser`);
  await until(() => opened.length === 1, 'the worker was asked to open');
  const worker = await connect(`${base}/worker?workerId=w1&ticket=${opened[0]!}`);
  assert.ok(worker.ws, 'worker attached');
  worker.ws!.on('message', (data, binary) =>
    worker.ws!.send(binary ? Buffer.concat([Buffer.from('ok:'), data as Buffer]) : `ok:${data}`, {
      binary,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));

  failOpen(new Error('late control rpc timeout'));
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(
    browser.ws!.readyState,
    WebSocket.OPEN,
    'late open failure must not close an attached viewer',
  );
  browser.ws!.send('ping');
  await until(
    () => browser.got!.includes('ok:ping'),
    'the live relay still forwards frames after late open rejection',
  );
  browser.ws!.close();
  await worker.closed;
});

test('a takeover moves the same lease’s view from watch to control and a hand back moves it back; the older view gives way and is never counted as a second viewer (D-1091)', async (t) => {
  const h = await household(t);
  const lease = (await h.runtime.cloud.acquire({
    chatId: h.chatId,
    requestId: randomUUID(),
  })) as Leased;
  assert.equal(await (await h.socket(h.owner, '', 'watch')).status, 400);
  assert.equal(await (await h.socket(h.owner, 'another-job', 'watch')).closed, 4410);
  assert.equal(await (await h.socket(h.owner, lease.jobId, 'control')).closed, 4410);
  assert.equal(h.host.tickets.length, 0);
  const watching = await h.socket(h.owner, lease.jobId, 'watch');
  assert.ok(watching.ws);
  await until(() => h.host.tickets.length === 1, 'the watch view opened');
  assert.deepEqual(h.host.modes.slice(-1), ['watch']);

  await h.runtime.cloud.takeover({ chatId: h.chatId, jobId: lease.jobId, account: 'owner' });
  assert.equal(await (await h.socket(h.owner, lease.jobId, 'watch')).closed, 4410);
  const driving = await h.socket(h.owner, lease.jobId, 'control');
  assert.ok(driving.ws, 'the new view is not refused as another viewer');
  assert.equal(await watching.closed, 4410, 'the read-only view ended');
  await until(() => h.host.tickets.length === 2, 'the control view opened');
  assert.deepEqual(h.host.modes.slice(-1), ['control']);
  driving.ws.send('click');
  await until(() => h.host.received.includes('click'), 'a person’s input reaches the computer');

  await h.runtime.cloud.handback({ chatId: h.chatId, jobId: lease.jobId, account: 'owner' });
  assert.equal(await driving.closed, 4410, 'control ended with the hand back');
  assert.equal(await (await h.socket(h.owner, lease.jobId, 'control')).closed, 4410);
  const again = await h.socket(h.owner, lease.jobId, 'watch');
  assert.ok(again.ws);
  await until(() => h.host.tickets.length === 3, 'the watch view opened again');
  assert.deepEqual(h.host.modes.slice(-1), ['watch']);

  const second = await h.socket(h.owner, lease.jobId, 'watch');
  assert.equal(await second.closed, 4409, 'without take=1 a second viewer gets busy');

  const transferred = await h.socket(h.owner, lease.jobId, 'watch', { origin }, { take: '1' });
  assert.ok(transferred.ws, 'same owner with take=1 transfers the live stream cleanly');
  assert.equal(await again.closed, 4410, 'the earlier viewer closes when transferred');
  await until(() => h.host.tickets.length === 4, 'transferred view opened');
  assert.equal(
    await (
      await h.socket(h.naledi, lease.jobId, 'watch', { origin }, { take: '1' })
    ).closed,
    4403,
    'another account can never transfer the owner’s viewer',
  );
  transferred.ws.close();
});
