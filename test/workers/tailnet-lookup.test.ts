import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { WorkerAgent } from '../../workers/agent.mjs';
import {
  createTailnetLookup,
  hasLocalTailscaleInterface,
  isTailnetHost,
  isTailscaleAddress,
} from '../../workers/agent/tailnet-lookup.ts';
import { fake } from '../support/fake.ts';
import type { LookupAddress } from 'node:dns';
import type { AddressInfo, LookupFunction } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import type { WorkerAgentOptions } from '../../workers/agent.mjs';
import type { CoordinatorSocket, SocketConstructor } from '../../workers/agent/state.ts';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(predicate: () => unknown, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('condition was not met in time');
}

function runLookupAll(lookup: LookupFunction, hostname: string, family?: 4 | 6) {
  return new Promise<LookupAddress[]>((resolve, reject) => {
    lookup(hostname, { all: true, ...(family ? { family } : {}) }, (error, addresses: unknown) => {
      if (error) reject(error);
      else resolve(addresses as LookupAddress[]);
    });
  });
}

function runLookupOne(lookup: LookupFunction, hostname: string, family?: 4 | 6) {
  return new Promise<{ address: string; family: number | undefined }>((resolve, reject) => {
    lookup(hostname, family ? { family } : {}, (error, address, resolvedFamily) => {
      if (error) reject(error);
      else resolve({ address: String(address), family: resolvedFamily });
    });
  });
}

test('isTailnetHost and isTailscaleAddress distinguish tailnet addresses from Funnel and MagicDNS', () => {
  assert.equal(isTailnetHost('botroom-vps.tail1234.ts.net'), true);
  assert.equal(isTailnetHost('BOTROOM-VPS.TAIL1234.TS.NET.'), true);
  assert.equal(isTailnetHost('.ts.net'), false);
  assert.equal(isTailnetHost('ts.net'), false);
  assert.equal(isTailnetHost('botroom.example.com'), false);

  assert.equal(isTailscaleAddress('100.64.0.1'), true);
  assert.equal(isTailscaleAddress('100.64.0.42'), true);
  assert.equal(isTailscaleAddress('100.127.255.254'), true);
  assert.equal(isTailscaleAddress('100.100.100.100'), false);
  assert.equal(isTailscaleAddress('100.63.255.255'), false);
  assert.equal(isTailscaleAddress('100.128.0.0'), false);
  assert.equal(isTailscaleAddress('176.58.88.82'), false);
  assert.equal(isTailscaleAddress('192.168.1.50'), false);

  assert.equal(isTailscaleAddress('fd7a:115c:a1e0::ea01:b9ae'), true);
  assert.equal(isTailscaleAddress('fd7a:115c:a1e0::352a:e910%tailscale0'), true);
  assert.equal(isTailscaleAddress('fd7a:115c:a1e0::53'), false);
  assert.equal(isTailscaleAddress('fd7a:115c:a1e0:0:0:0:0:53'), false);
  assert.equal(isTailscaleAddress('2a00:dd80:3a::131'), false);

  const tailscaleIface: NodeJS.Dict<NetworkInterfaceInfo[]> = {
    tailscale0: [
      {
        address: '100.64.0.15',
        netmask: '255.255.255.255',
        family: 'IPv4',
        mac: '00:00:00:00:00:00',
        internal: false,
        cidr: '100.64.0.15/32',
      },
    ],
  };
  const lanOnlyIface: NodeJS.Dict<NetworkInterfaceInfo[]> = {
    enp7s0: [
      {
        address: '192.168.1.50',
        netmask: '255.255.255.0',
        family: 'IPv4',
        mac: '00:00:00:00:00:00',
        internal: false,
        cidr: '192.168.1.50/24',
      },
    ],
  };
  assert.equal(hasLocalTailscaleInterface(tailscaleIface), true);
  assert.equal(hasLocalTailscaleInterface(lanOnlyIface), false);
});

test('createTailnetLookup recovers via MagicDNS when OS DNS returns Funnel public IPs for a ts.net host', async () => {
  const fallbacks: Array<{ hostname: string; osAddresses: string[]; tailnetAddresses: string[] }> =
    [];
  let magicCalls = 0;
  const poisonedOsLookup = fake<LookupFunction>((_hostname, _options, callback) => {
    (callback as (error: null, addresses: LookupAddress[]) => void)(null, [
      { address: '176.58.88.82', family: 4 },
      { address: '2a00:dd80:3a::131', family: 6 },
    ]);
  });
  const lookup = createTailnetLookup({
    osLookup: poisonedOsLookup,
    hasTailscale: () => true,
    magicDnsResolve: async () => {
      magicCalls += 1;
      return [{ address: '100.64.0.42', family: 4 }];
    },
    onFallback: (event) => fallbacks.push(event),
  });

  const all = await runLookupAll(lookup, 'botroom-vps.tail1234.ts.net');
  assert.deepEqual(all, [{ address: '100.64.0.42', family: 4 }]);
  assert.equal(magicCalls, 1);
  assert.deepEqual(fallbacks, [
    {
      hostname: 'botroom-vps.tail1234.ts.net',
      osAddresses: ['176.58.88.82', '2a00:dd80:3a::131'],
      tailnetAddresses: ['100.64.0.42'],
    },
  ]);

  const single = await runLookupOne(lookup, 'botroom-vps.tail1234.ts.net');
  assert.deepEqual(single, { address: '100.64.0.42', family: 4 });
});

test('createTailnetLookup strips Funnel IPs when OS DNS returns mixed tailnet and public addresses', async () => {
  let magicCalls = 0;
  const mixedOsLookup = fake<LookupFunction>((_hostname, _options, callback) => {
    (callback as (error: null, addresses: LookupAddress[]) => void)(null, [
      { address: '2a00:dd80:3a::131', family: 6 },
      { address: '100.64.0.42', family: 4 },
      { address: '176.58.88.82', family: 4 },
    ]);
  });
  const lookup = createTailnetLookup({
    osLookup: mixedOsLookup,
    hasTailscale: () => true,
    magicDnsResolve: async () => {
      magicCalls += 1;
      return [];
    },
  });

  const all = await runLookupAll(lookup, 'botroom-vps.tail1234.ts.net');
  assert.deepEqual(all, [{ address: '100.64.0.42', family: 4 }]);
  assert.equal(magicCalls, 0);
});

test('createTailnetLookup recovers when OS DNS fails with ENOTFOUND and keeps public Funnel fallback when MagicDNS has no record', async () => {
  const failingOsLookup = fake<LookupFunction>((hostname, _options, callback) => {
    callback(
      Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
      '',
      0,
    );
  });
  const recovered = createTailnetLookup({
    osLookup: failingOsLookup,
    hasTailscale: () => true,
    magicDnsResolve: async () => [{ address: '100.64.0.42', family: 4 }],
  });
  assert.deepEqual(await runLookupAll(recovered, 'botroom-vps.tail1234.ts.net'), [
    { address: '100.64.0.42', family: 4 },
  ]);

  const funnelOnlyOsLookup = fake<LookupFunction>((_hostname, _options, callback) => {
    (callback as (error: null, addresses: LookupAddress[]) => void)(null, [
      { address: '176.58.88.82', family: 4 },
    ]);
  });
  const funnelFallback = createTailnetLookup({
    osLookup: funnelOnlyOsLookup,
    hasTailscale: () => true,
    magicDnsResolve: async () => [],
  });
  assert.deepEqual(await runLookupAll(funnelFallback, 'other-tailnet.ts.net'), [
    { address: '176.58.88.82', family: 4 },
  ]);

  let magicCalls = 0;
  const offTailnet = createTailnetLookup({
    osLookup: funnelOnlyOsLookup,
    hasTailscale: () => false,
    magicDnsResolve: async () => {
      magicCalls += 1;
      return [{ address: '100.64.0.42', family: 4 }];
    },
  });
  assert.deepEqual(await runLookupAll(offTailnet, 'botroom-vps.tail1234.ts.net'), [
    { address: '176.58.88.82', family: 4 },
  ]);
  assert.equal(magicCalls, 0);
});

test('worker attaches tailnet lookup only for ts.net coordinators', async (t) => {
  const dir = mkdtempSync(
    join(realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir()), 'botroom-tailnet-opt-'),
  );
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const seenOptions: Array<{ host: string; hasLookup: boolean }> = [];
  class RecordingSocket {
    readyState = 0;
    bufferedAmount = 0;
    constructor(url: URL, options: ConstructorParameters<SocketConstructor>[1]) {
      seenOptions.push({ host: url.hostname, hasLookup: typeof options.lookup === 'function' });
    }
    send() {}
    terminate() {}
    close() {}
    on() {
      return this;
    }
  }
  const worker = new WorkerAgent(
    {
      coordinatorUrl: 'https://botroom-vps.tail1234.ts.net:8443',
      name: 'Workbox',
      stateDir: join(dir, 'state'),
      workspaces: { fixture: workspace },
      commands: { node: { binary: process.execPath } },
      engines: {},
    },
    {
      WebSocketImpl: RecordingSocket as unknown as SocketConstructor,
      fetchImpl: fake<NonNullable<WorkerAgentOptions['fetchImpl']>>(async () => ({
        ok: true,
        json: async () => ({ workerId: 'worker-workbox', token: 'worker-token' }),
      })),
      log: { log() {}, error() {} },
    },
  );
  t.after(async () => {
    await worker.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await worker.start({ enroll: 'fixture' });
  assert.deepEqual(seenOptions, [{ host: 'botroom-vps.tail1234.ts.net', hasLookup: true }]);
});

test('worker logs deduplicated HTTP 502 errors across coordinator restart and logs recovery on reconnect', async (t) => {
  const dir = mkdtempSync(
    join(realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir()), 'botroom-restart-502-'),
  );
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  let phase: 'up' | '502' = 'up';
  let upgrades = 0;
  let rejected502 = 0;
  let hellos = 0;
  const wss = new WebSocketServer({ noServer: true });
  const server = createServer((_request, response) => {
    response.writeHead(404);
    response.end();
  });
  server.on('upgrade', (request, socket, head) => {
    if (phase === '502') {
      rejected502 += 1;
      socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      return;
    }
    upgrades += 1;
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.on('message', (bytes) => {
        const message = JSON.parse(bytes.toString()) as { type?: string };
        if (message.type === 'hello') hellos += 1;
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const infoLines: string[] = [];
  const errorLines: string[] = [];
  const worker = new WorkerAgent(
    {
      coordinatorUrl: `http://127.0.0.1:${port}`,
      name: 'Workbox',
      stateDir: join(dir, 'state'),
      workspaces: { fixture: workspace },
      commands: { node: { binary: process.execPath } },
      engines: {},
    },
    {
      fetchImpl: fake<NonNullable<WorkerAgentOptions['fetchImpl']>>(async () => ({
        ok: true,
        json: async () => ({ workerId: 'worker-workbox', token: 'worker-token' }),
      })),
      log: {
        log: (line) => infoLines.push(line),
        error: (line) => errorLines.push(line),
      },
    },
  );
  t.after(async () => {
    await worker.close();
    for (const client of wss.clients) client.terminate();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  await worker.start({ enroll: 'fixture' });
  await until(() => hellos === 1);

  phase = '502';
  worker.retryMs = 50;
  for (const client of wss.clients) client.close(1001, 'Coordinator closing');
  await until(() => rejected502 >= 2);
  phase = 'up';
  await until(() => upgrades === 2 && hellos === 2);

  const http502Errors = errorLines.filter((line) => line.includes('HTTP 502'));
  assert.equal(http502Errors.length, 1, errorLines.join('\n'));
  assert.ok(
    infoLines.some((line) => line.includes('reconnected to')),
    infoLines.join('\n'),
  );
  assert.ok((worker.socket as CoordinatorSocket | null)?.readyState === 1);
});

test('worker logs deduplicated socket errors when remote resets handshakes and logs recovery', async (t) => {
  const dir = mkdtempSync(
    join(realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir()), 'botroom-restart-reset-'),
  );
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  let phase: 'up' | 'reset' = 'up';
  let resets = 0;
  let hellos = 0;
  const wss = new WebSocketServer({ noServer: true });
  const server = createServer((_request, response) => {
    response.writeHead(404);
    response.end();
  });
  server.on('upgrade', (request, socket, head) => {
    if (phase === 'reset') {
      resets += 1;
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.on('message', (bytes) => {
        const message = JSON.parse(bytes.toString()) as { type?: string };
        if (message.type === 'hello') hellos += 1;
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const infoLines: string[] = [];
  const errorLines: string[] = [];
  const worker = new WorkerAgent(
    {
      coordinatorUrl: `http://127.0.0.1:${port}`,
      name: 'Workbox',
      stateDir: join(dir, 'state'),
      workspaces: { fixture: workspace },
      commands: { node: { binary: process.execPath } },
      engines: {},
    },
    {
      fetchImpl: fake<NonNullable<WorkerAgentOptions['fetchImpl']>>(async () => ({
        ok: true,
        json: async () => ({ workerId: 'worker-workbox', token: 'worker-token' }),
      })),
      log: {
        log: (line) => infoLines.push(line),
        error: (line) => errorLines.push(line),
      },
    },
  );
  t.after(async () => {
    await worker.close();
    for (const client of wss.clients) client.terminate();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  await worker.start({ enroll: 'fixture' });
  await until(() => hellos === 1);

  phase = 'reset';
  worker.retryMs = 50;
  for (const client of wss.clients) client.close(1001, 'Coordinator closing');
  await until(() => resets >= 2);
  phase = 'up';
  await until(() => hellos === 2);

  const socketErrors = errorLines.filter((line) => line.includes('coordinator connection failed'));
  assert.equal(socketErrors.length, 1, errorLines.join('\n'));
  assert.ok(
    infoLines.some((line) => line.includes('reconnected to')),
    infoLines.join('\n'),
  );
});
