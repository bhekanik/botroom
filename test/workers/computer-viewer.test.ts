import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { WorkerAgent } from '../../workers/agent.mjs';
import { assertGuard } from '../../workers/computer-guard.ts';
import { BASE_IMAGE_ID, createFakePodman } from '../support/fake-podman.ts';
import { fake as standIn } from '../support/fake.ts';
import type { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { RawData, WebSocket } from 'ws';
import type { ReceivedMessage } from '../../workers/agent.mjs';
import type { PodmanContainer } from '../support/fake-podman.ts';

type FakePodman = ReturnType<typeof createFakePodman>;
type Viewed = PodmanContainer & { viewer?: { password: string; port: number; mode: string } };
type Client = WebSocket & EventEmitter;
type Reply = {
  ok?: boolean;
  error?: string;
  definitive?: boolean;
  result: { status: number; contentType: string; body: string; opened?: boolean };
};

const WS = 'workspace-1';
const labels = {
  botroomWorkspace: WS,
  botroomComputer: 'computer one',
  botroomOperation: 'op',
  botroomRole: 'primary',
};
const VIEWER = { 'org.botroom.viewer': 'voxl-21f194f9' };
const ASSETS: Record<string, [string, string]> = {
  '/': ['text/html; charset=utf-8', '<!doctype html><script src="client.js"></script>'],
  '/client.js': ['text/javascript', 'console.log(1)'],
};

async function voxl(
  t: TestContext,
  fake: FakePodman,
  { greet = null }: { greet?: Buffer | null } = {},
) {
  const password = () =>
    (Object.values(fake.state().containers)[0] as Viewed | undefined)?.viewer?.password;
  const seen: {
    requests: { url?: string; host?: string; authorization?: string }[];
    sockets: Client[];
    received: string[];
  } = { requests: [], sockets: [], received: [] };
  const server = createServer((request, response) => {
    seen.requests.push({
      url: request.url,
      host: request.headers.host,
      authorization: request.headers.authorization,
    });
    if (request.headers.authorization !== `Bearer ${password()}`) {
      response.writeHead(401).end();
      return;
    }
    const asset = ASSETS[request.url!];
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': asset[0] }).end(asset[1]);
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws' || request.headers.authorization !== `Bearer ${password()}`) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (client) => {
      client.on('message', (data) => seen.received.push(Buffer.from(data as Buffer).toString()));
      if (greet) client.send(greet, { binary: true });
      seen.sockets.push(client as Client);
      (wss as typeof wss & EventEmitter).emit('connection', client);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fake.update((state) => {
    state.viewerPort = (server.address() as AddressInfo).port;
  });
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return seen;
}

async function impostor(t: TestContext, fake: FakePodman, starts: number) {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization ?? '');
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fake.update((state) => {
    state.impostorPort = (server.address() as AddressInfo).port;
    state.impostorStarts = starts;
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return seen;
}

async function coordinator(t: TestContext, { greet = null }: { greet?: Buffer | null } = {}) {
  const seen: {
    upgrades: { url?: string; authorization?: string }[];
    sockets: Client[];
    received: string[];
  } = { upgrades: [], sockets: [], received: [] };
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    seen.upgrades.push({ url: request.url, authorization: request.headers.authorization });
    wss.handleUpgrade(request, socket, head, (client) => {
      client.on('message', (data) => seen.received.push(Buffer.from(data as Buffer).toString()));
      if (greet) client.send(greet, { binary: true });
      seen.sockets.push(client as Client);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function worker(
  t: TestContext,
  { coordinatorUrl = 'http://127.0.0.1:9', viewer = true } = {},
) {
  const fake = createFakePodman();
  if (viewer)
    fake.update((state) => {
      state.images[BASE_IMAGE_ID]!.Labels = { ...VIEWER };
    });
  const root = mkdtempSync(join(tmpdir(), 'botroom-viewer-'));
  const scratch = join(root, 'scratch');
  mkdirSync(scratch);
  const replies: unknown[] = [];
  const agent = new WorkerAgent(
    {
      coordinatorUrl,
      name: 'workbox',
      stateDir: join(root, 'state'),
      workspaces: { scratch },
      computerHost: { enabled: true, podman: fake.path },
    },
    {
      send: (message) => replies.push(message),
      guard: (computers) => assertGuard(computers, { targets: ['127.0.0.1'] }),
      log: { log() {}, error() {} },
    },
  );
  t.after(() => agent.close());
  agent.credentials = { workerId: 'worker-1', token: 'worker-token', coordinatorUrl };
  const call = (op: string, args: Record<string, unknown> = {}) =>
    agent.computers!.handle({
      op,
      timeoutMs: 20_000,
      args: { workspace: WS, ...args },
    }) as Promise<{ id: string }>;
  const { id } = await call('create', { operationId: 'op', labels, timeoutMs: null });
  const rpc = async (op: string, args: Record<string, unknown>) => {
    replies.length = 0;
    await agent.computerCall(
      standIn<ReceivedMessage>({
        type: 'computer',
        id: 'call-1',
        op,
        timeoutMs: 20_000,
        args: { workspace: WS, id, ...args },
      }),
      null,
    );
    return replies.at(-1) as Reply;
  };
  return { agent, fake, call, rpc, id };
}

const until = async (check: () => unknown, ms = 5000) => {
  for (
    const end = Date.now() + ms;
    Date.now() < end;
    await new Promise((wake) => setTimeout(wake, 20))
  )
    if (check()) return;
  assert.fail('timed out waiting');
};

test('a view is refused unless it is a person’s, in a mode the coordinator named, and a path outside the allowlist is refused before anything runs', async (t) => {
  const { fake, rpc } = await worker(t);
  fake.clearCalls();
  for (const person of [undefined, false, 'true', 1]) {
    assert.equal(
      (await rpc('viewAsset', { person, mode: 'control', path: '/' })).error,
      'view_not_permitted',
      `person: ${person}`,
    );
    assert.equal(
      (await rpc('viewOpen', { person, mode: 'control', ticket: 'x'.repeat(43) })).error,
      'view_not_permitted',
      `person: ${person}`,
    );
  }
  for (const mode of [undefined, 'Watch', true]) {
    for (const [op, args] of [
      ['viewAsset', { path: '/' }],
      ['viewOpen', { ticket: 'x'.repeat(43) }],
    ] as const) {
      const reply = await rpc(op, { person: true, mode, ...args });
      assert.deepEqual(
        [reply.ok, reply.error, reply.definitive],
        [false, 'invalid_view_mode', true],
        `${op} mode: ${mode}`,
      );
    }
  }
  for (const path of [
    '/screenshot',
    '/files/download',
    '/mic.js',
    '/ws',
    '/client.js?x=1',
    '/../client.js',
    '//client.js',
    null,
  ]) {
    const reply = await rpc('viewAsset', { person: true, mode: 'control', path });
    assert.deepEqual(
      [reply.ok, reply.error, reply.definitive],
      [false, 'view_path_refused', true],
      `path: ${path}`,
    );
  }
  assert.deepEqual(fake.calls(), [], 'no Podman call, so no exec');
});

test('an asset comes from voxl with the worker’s password and port, both in no start argv, after voxl proved the port is its own', async (t) => {
  const { fake, call, rpc, id } = await worker(t);
  const seen = await voxl(t, fake);
  const reply = await rpc('viewAsset', { person: true, mode: 'control', path: '/client.js' });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(
    { ...reply.result, body: Buffer.from(reply.result.body, 'base64').toString() },
    { status: 200, contentType: 'text/javascript', body: 'console.log(1)' },
  );
  assert.equal(
    (await rpc('viewAsset', { person: true, mode: 'control', path: '/' })).result.status,
    200,
  );
  const { password, port, mode } = (fake.state().containers[id] as Viewed).viewer!;
  assert.ok(password.length >= 32);
  assert.equal(mode, 'control');
  assert.ok(Number.isInteger(port) && port >= 20000 && port <= 29999, `port ${port}`);
  assert.ok(seen.requests.every((request) => request.host === `localhost:${port}`));
  assert.deepEqual(
    seen.requests.map((request) => [request.url, request.authorization === `Bearer ${password}`]),
    [
      ['/', true],
      ['/', false],
      ['/client.js', true],
      ['/', true],
    ],
  );
  const starts = fake.calls().filter((argv) => argv.includes('/usr/local/bin/botroom-viewer'));
  assert.deepEqual(starts, [
    [
      'exec',
      '--detach',
      '--env=VOXL_PASSWORD',
      '--env=VOXL_PORT',
      '--env=VOXL_MODE',
      id,
      '/usr/local/bin/botroom-viewer',
    ],
  ]);
  assert.equal(
    fake.calls().some((argv) => argv.some((arg) => arg.includes(password))),
    false,
  );
  fake.update((state) => {
    state.images[BASE_IMAGE_ID]!.Labels = { ...VIEWER, 'org.botroom.contain': '1' };
  });
  await call('validate', { id });
  await call('contain', { id });
  assert.equal(
    (await rpc('viewAsset', { person: true, mode: 'control', path: '/' })).result.status,
    200,
  );
  const renewed = (fake.state().containers[id] as Viewed).viewer!;
  assert.notEqual(
    renewed.password,
    password,
    'a containment killed the desktop’s processes, so the next view starts and proves its own voxl',
  );
  await call('pause', { id });
  assert.equal(
    (await rpc('viewAsset', { person: true, mode: 'control', path: '/' })).error,
    'computer_not_running',
  );
});

test(
  'a listener that answers a wrong password is not voxl: it is stopped and another port tried, and after three the viewer is unavailable',
  { timeout: 20_000 },
  async (t) => {
    const { fake, rpc, id } = await worker(t);
    const seen = await voxl(t, fake);
    const taken = await impostor(t, fake, 1);
    const reply = await rpc('viewAsset', { person: true, mode: 'watch', path: '/' });
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.equal(
      taken.length,
      2,
      'the impostor got the right password and then a wrong one, and nothing after',
    );
    assert.equal(
      seen.requests.at(-1)!.authorization,
      `Bearer ${(fake.state().containers[id] as Viewed).viewer!.password}`,
    );
    const tail = (argv: string[]) => argv.slice(argv.indexOf(id) + 1).join(' ');
    assert.deepEqual(
      fake
        .calls()
        .map(tail)
        .filter((step) => /botroom-viewer|pkill/.test(step)),
      [
        '/usr/bin/pkill -x voxl',
        '/usr/local/bin/botroom-viewer',
        '/usr/bin/pkill -x voxl',
        '/usr/bin/pkill -x voxl',
        '/usr/local/bin/botroom-viewer',
      ],
    );

    fake.clearCalls();
    fake.update((state) => {
      state.impostorStarts = 3;
    });
    const refused = await rpc('viewAsset', { person: true, mode: 'control', path: '/' });
    assert.deepEqual([refused.ok, refused.error], [false, 'viewer_unavailable']);
    assert.equal(
      fake.calls().filter((argv) => argv.includes('/usr/local/bin/botroom-viewer')).length,
      3,
    );
    assert.equal(taken.length, 8);
    assert.equal(
      (fake.state().containers[id] as Viewed).viewer,
      undefined,
      'the last start was stopped',
    );
  },
);

test(
  'a view relays frames both ways unchanged, closing either side closes the other, and the last view stops voxl',
  { timeout: 20_000 },
  async (t) => {
    const { url, seen: coordinated } = await coordinator(t, { greet: Buffer.from('early-input') });
    const { fake, rpc, id } = await worker(t, { coordinatorUrl: url });
    const seen = await voxl(t, fake, { greet: Buffer.from('first-frame') });
    const ticket = 'T'.repeat(43);
    for (const [closer, mode] of [
      ['coordinator', 'control'],
      ['voxl', 'watch'],
    ]) {
      const personCount = coordinated.received.length;
      const screenCount = seen.received.length;
      const reply = await rpc('viewOpen', { person: true, mode, ticket });
      assert.deepEqual([reply.ok, reply.result], [true, { opened: true }], JSON.stringify(reply));
      assert.equal(
        (fake.state().containers[id] as Viewed).viewer!.mode,
        mode,
        'voxl started in the mode the coordinator named',
      );
      await until(() => coordinated.sockets.length && seen.sockets.length);
      const [person] = coordinated.sockets.splice(0) as [Client],
        [screen] = seen.sockets.splice(0) as [Client];
      assert.deepEqual(coordinated.upgrades.at(-1), {
        url: `/api/worker/view?workerId=worker-1&ticket=${ticket}`,
        authorization: 'Bearer worker-token',
      });
      await until(
        () => coordinated.received.length > personCount && seen.received.length > screenCount,
      );
      assert.deepEqual(
        [coordinated.received.slice(personCount), seen.received.slice(screenCount)],
        [['first-frame'], ['early-input']],
      );
      const received: { person: [boolean, string][]; screen: [boolean, string][] } = {
        person: [],
        screen: [],
      };
      person.on('message', (data: RawData, binary: boolean) =>
        received.person.push([binary, Buffer.from(data as Buffer).toString('hex')]),
      );
      screen.on('message', (data: RawData, binary: boolean) =>
        received.screen.push([binary, Buffer.from(data as Buffer).toString('hex')]),
      );
      screen.send(Buffer.from([0, 1, 2, 255]), { binary: true });
      screen.send('{"type":"stats"}', { binary: false });
      person.send(Buffer.from([9, 8]), { binary: true });
      person.send('{"type":"key"}', { binary: false });
      await until(() => received.person.length === 2 && received.screen.length === 2);
      assert.deepEqual(received.person, [
        [true, '000102ff'],
        [false, Buffer.from('{"type":"stats"}').toString('hex')],
      ]);
      assert.deepEqual(received.screen, [
        [true, '0908'],
        [false, Buffer.from('{"type":"key"}').toString('hex')],
      ]);
      const [closing, other] = closer === 'coordinator' ? [person, screen] : [screen, person];
      const otherClosed = once(other, 'close');
      closing.close();
      await otherClosed;
      await until(() => !(fake.state().containers[id] as Viewed).viewer);
    }
    assert.equal(
      fake.calls().filter((argv) => argv.includes('/usr/local/bin/botroom-viewer')).length,
      2,
    );
  },
);
