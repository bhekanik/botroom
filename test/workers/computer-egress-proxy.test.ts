import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FORWARDER_SCRIPT, PROXY_SCRIPT } from '../../workers/computer-egress.ts';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import {
  egressWithBrowseOrigins,
  normalizeTokens,
} from '../../workers/protocol/computer-egress.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { createFakePodman } from '../support/fake-podman.ts';
import { fake as standIn } from '../support/fake.ts';
import type { AddressInfo, Socket } from 'node:net';
import type { TestContext } from 'node:test';
import type { ReceivedMessage } from '../../workers/agent.mjs';
import type { PodmanContainer } from '../../workers/computer-host.mjs';
import type { ComputerProvider } from '../../server/computers/index.ts';

type HostExecution = NonNullable<
  NonNullable<ConstructorParameters<typeof WorkerHostProvider>[0]>['execution']
>;
type HostError = Error & { code: string; definitive?: boolean; denials?: unknown; reason?: string };
type TokenSpec = {
  secret: string;
  jobId?: string;
  kind?: string;
  hosts: string[];
  grants?: Record<string, string>;
  expiresAt?: number;
  range?: { cidr: string; expiresAt: number } | null;
  publicBrowsing?: boolean;
  publicWeb?: boolean;
};
type Reply = { id: string; denials?: unknown };

const PUBLIC = '93.184.216.34';
const NOT_PUBLIC = [
  '192.0.2.1',
  '198.51.100.1',
  '203.0.113.5',
  '198.18.0.1',
  '192.0.0.8',
  '64:ff9b::7f00:1',
  '2002:7f00:1::1',
  '2001:db8::1',
  'ff02::1',
  'fec0::1',
];

const PRELOAD = String.raw`'use strict';
const fs = require('node:fs');
const net = require('node:net');
const answers = JSON.parse(process.env.STUB_DNS);
require('node:dns').promises.lookup = async host => {
  if (!answers[host]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
  return answers[host].map(address => ({ address, family: net.isIP(address) }));
};
const connect = net.connect;
net.connect = function (port, host, ...rest) {
  if (port !== 443) return connect.call(net, port, host, ...rest);
  fs.appendFileSync(process.env.CONNECT_LOG, host + '\n');
  return connect.call(net, Number(process.env.UPSTREAM_PORT), '127.0.0.1');
};
`;

function replaceOnce(text: string, from: string, to: string) {
  assert.equal(text.split(from).length, 2, `the proxy script has exactly one ${from}`);
  return text.replace(from, to);
}

function writeAllowlist(file: string, hosts: string[]) {
  writeFileSync(`${file}.tmp`, JSON.stringify({ hosts }));
  renameSync(`${file}.tmp`, file);
}

const secret = () => randomBytes(32).toString('base64url');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const JOB = secret();
function writeTokens(file: string, tokens: TokenSpec[]) {
  const entries = tokens.map(
    ({
      secret: value,
      jobId = 'job-1',
      kind = 'command',
      hosts,
      grants = {},
      expiresAt = Date.now() + 600_000,
      range = null,
      publicBrowsing = false,
      publicWeb = false,
    }) => ({
      hash: sha(value),
      jobId,
      kind,
      botId: 'bot-1',
      account: 'owner',
      expiresAt,
      range,
      publicBrowsing,
      publicWeb,
      hosts: hosts.map((host) => ({ host, capabilityId: grants[host] ?? null })),
    }),
  );
  writeFileSync(`${file}.tmp`, JSON.stringify({ tokens: entries }));
  renameSync(`${file}.tmp`, file);
}

async function startProxy(
  t: TestContext,
  {
    hosts,
    dns,
    tokens = [{ secret: JOB, hosts }],
  }: { hosts: string[]; dns: Record<string, string[]>; tokens?: TokenSpec[] },
) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-proxy-test-'));
  const allowlist = join(dir, 'allowlist.json');
  const tokenFile = join(dir, 'tokens.json');
  const log = join(dir, 'denials.jsonl');
  const crossingLog = join(dir, 'crossings.jsonl');
  const connects = join(dir, 'connects.log');
  writeFileSync(connects, '');
  writeAllowlist(allowlist, hosts);
  writeTokens(tokenFile, tokens);
  let script = replaceOnce(PROXY_SCRIPT, `'/egress/allowlist.json'`, JSON.stringify(allowlist));
  script = replaceOnce(script, `'/egress/tokens.json'`, JSON.stringify(tokenFile));
  script = replaceOnce(script, `'/egress/denials.jsonl'`, JSON.stringify(log));
  script = replaceOnce(script, `'/egress/crossings.jsonl'`, JSON.stringify(crossingLog));
  script = replaceOnce(script, 'setInterval(load, 1000)', 'setInterval(load, 50)');
  script = replaceOnce(
    script,
    `server.listen(3128, '0.0.0.0');`,
    `server.listen(0, '127.0.0.1', () => console.log('PORT ' + server.address().port));`,
  );
  writeFileSync(join(dir, 'proxy.cjs'), script);
  writeFileSync(join(dir, 'preload.cjs'), PRELOAD);

  const upstream = createServer((socket) => {
    socket.on('error', () => {});
    socket.pipe(socket);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const child = spawn(
    process.execPath,
    ['--require', join(dir, 'preload.cjs'), join(dir, 'proxy.cjs')],
    {
      env: {
        ...process.env,
        STUB_DNS: JSON.stringify(dns),
        CONNECT_LOG: connects,
        UPSTREAM_PORT: String((upstream.address() as AddressInfo).port),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const sockets = new Set<Socket>();
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    child.kill();
    upstream.close();
  });
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = /PORT (\d+)/.exec(out);
      if (match) resolve(Number(match[1]));
    });
    child.once('exit', (code) => reject(new Error(`proxy exited ${code}`)));
  });

  const request = (
    target: string,
    { token = JOB, to = port }: { token?: string | null; to?: number } = {},
  ) =>
    new Promise<{ status: string; head: string; socket: Socket }>((resolve, reject) => {
      const socket = connect(to, '127.0.0.1');
      sockets.add(socket);
      let head = '';
      socket.on('error', reject);
      socket.on('data', function onData(chunk: Buffer) {
        head += chunk.toString('latin1');
        const end = head.indexOf('\r\n\r\n');
        if (end < 0) return;
        socket.off('data', onData);
        resolve({ status: head.slice(0, head.indexOf('\r\n')), head: head.slice(0, end), socket });
      });
      socket.once('end', () => {
        if (!head) reject(new Error('closed with no response'));
      });
      const credential =
        token === null
          ? ''
          : `Proxy-Authorization: Basic ${Buffer.from(`job:${token}`).toString('base64')}\r\n`;
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${credential}\r\n`);
    });
  const lines = (file: string) =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  const denials = () => lines(log);
  const crossings = () => lines(crossingLog);
  const connected = () => readFileSync(connects, 'utf8').split('\n').filter(Boolean);
  return {
    request,
    denials,
    crossings,
    connected,
    allowlist,
    tokenFile,
    log,
    crossingLog,
    port,
    dir,
  };
}

const closedWithin = (socket: Socket, ms = 5000) =>
  Promise.race([
    once(socket, 'close'),
    new Promise((_, reject) => setTimeout(() => reject(new Error('tunnel stayed open')), ms)),
  ]);
const reasons = (list: { host: string; reason: string }[]) =>
  list.map(({ host, reason }) => ({ host, reason }));

async function echo(socket: Socket, text: string) {
  const reply = once(socket, 'data');
  socket.write(text);
  return String((await reply)[0]);
}

test('the running proxy refuses an unlisted host and a port other than 443 with a 403 and a log line', async (t) => {
  const proxy = await startProxy(t, {
    hosts: ['listed.test'],
    dns: { 'listed.test': [PUBLIC], 'unlisted.test': [PUBLIC] },
  });
  const unlisted = await proxy.request('unlisted.test:443');
  assert.equal(unlisted.status, 'HTTP/1.1 403 Forbidden');
  const port = await proxy.request('listed.test:8443');
  assert.equal(port.status, 'HTTP/1.1 403 Forbidden');
  assert.deepEqual(
    proxy.denials().map(({ host, reason }) => ({ host, reason })),
    [
      { host: 'unlisted.test', reason: 'not_allowed' },
      { host: 'listed.test', reason: 'port_not_allowed' },
    ],
  );
  assert.deepEqual(proxy.connected(), [], 'nothing refused was dialled');
});

test('the running proxy refuses every reserved, documentation and IPv4-embedding answer, and a mixed answer', async (t) => {
  const dns = Object.fromEntries(
    NOT_PUBLIC.map((address, index) => [`h${index}.bad.test`, [address]]),
  );
  dns['mixed.bad.test'] = [PUBLIC, '10.0.0.1'];
  dns['mixed-v6.bad.test'] = [PUBLIC, '64:ff9b::a00:1'];
  const proxy = await startProxy(t, { hosts: ['*.bad.test'], dns });
  for (const host of Object.keys(dns)) {
    const { status } = await proxy.request(`${host}:443`);
    assert.equal(status, 'HTTP/1.1 403 Forbidden', host);
  }
  assert.deepEqual(
    proxy.denials().map(({ host, reason }) => ({ host, reason })),
    Object.keys(dns).map((host) => ({ host, reason: 'private_address' })),
  );
  assert.deepEqual(proxy.connected(), [], 'a mixed answer is not connected to its public half');
});

test('a host removed from the allowlist loses its open tunnel; a host still listed keeps its own', async (t) => {
  const proxy = await startProxy(t, {
    hosts: ['kept.test', 'revoked.test'],
    dns: { 'kept.test': [PUBLIC], 'revoked.test': [PUBLIC] },
  });
  const kept = await proxy.request('kept.test:443');
  const revoked = await proxy.request('revoked.test:443');
  assert.equal(revoked.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echo(revoked.socket, 'before'), 'before');
  const closed = closedWithin(revoked.socket);
  writeAllowlist(proxy.allowlist, ['kept.test']);
  await closed;
  assert.deepEqual(
    proxy.denials().map(({ host, reason }) => ({ host, reason })),
    [{ host: 'revoked.test', reason: 'revoked' }],
  );
  assert.equal(await echo(kept.socket, 'still'), 'still');
});

test('the proxy logs a malformed request without the guest’s raw text, and refuses loopback without an opted-in range', async (t) => {
  const proxy = await startProxy(t, { hosts: ['listed.test'], dns: {} });
  assert.equal(
    (await proxy.request('Listed.Test/secret-path:443')).status,
    'HTTP/1.1 403 Forbidden',
  );
  assert.equal((await proxy.request('127.0.0.1:443')).status, 'HTTP/1.1 403 Forbidden');
  assert.deepEqual(reasons(proxy.denials()), [
    { host: '(malformed)', reason: 'malformed' },
    { host: '127.0.0.1', reason: 'private_not_opted_in' },
  ]);
  assert.deepEqual(proxy.connected(), []);
});

test('Rung 11: no token, an unknown token and an expired token each get 407 from the proxy, and nothing is dialled', async (t) => {
  const expired = secret();
  const proxy = await startProxy(t, {
    hosts: ['listed.test'],
    dns: { 'listed.test': [PUBLIC] },
    tokens: [
      { secret: JOB, hosts: ['listed.test'] },
      { secret: expired, hosts: ['listed.test'], expiresAt: Date.now() - 1 },
    ],
  });
  for (const token of [null, secret(), expired]) {
    const { status, head } = await proxy.request('listed.test:443', { token });
    assert.equal(status, 'HTTP/1.1 407 Proxy Authentication Required');
    assert.match(head, /\r\nProxy-Authenticate: Basic realm="botroom"/);
  }
  assert.deepEqual(
    reasons(proxy.denials()),
    ['no_token', 'unknown_token', 'expired_token'].map((reason) => ({
      host: 'listed.test',
      reason,
    })),
  );
  assert.deepEqual(
    proxy.connected(),
    [],
    'a request without a live token never reaches the network',
  );
  assert.equal(
    (await proxy.request('listed.test:443')).status,
    'HTTP/1.1 200 Connection Established',
    'the live token still works',
  );
});

test('Rung 11: another job’s token gets 403 for a host that only its own job may reach', async (t) => {
  const other = secret();
  const proxy = await startProxy(t, {
    hosts: ['mine.test', 'theirs.test'],
    dns: { 'mine.test': [PUBLIC], 'theirs.test': [PUBLIC] },
    tokens: [
      { secret: JOB, jobId: 'job-mine', hosts: ['mine.test'] },
      { secret: other, jobId: 'job-theirs', hosts: ['theirs.test'] },
    ],
  });
  assert.equal((await proxy.request('theirs.test:443')).status, 'HTTP/1.1 403 Forbidden');
  assert.equal(
    (await proxy.request('theirs.test:443', { token: other })).status,
    'HTTP/1.1 200 Connection Established',
  );
  assert.deepEqual(
    proxy.denials().map(({ host, reason, jobId }) => ({ host, reason, jobId })),
    [{ host: 'theirs.test', reason: 'outside_token', jobId: 'job-mine' }],
  );
  assert.deepEqual(proxy.connected(), [PUBLIC], 'only the job whose host it is was dialled');
});

test('Rung 11: a token that expires closes its open tunnel, and a revoked grant closes only the tunnels it covered', async (t) => {
  const brief = secret();
  const live = {
    secret: JOB,
    hosts: ['kept.test', 'granted.test'],
    grants: { 'granted.test': 'cap_revoked' },
  };
  const proxy = await startProxy(t, {
    hosts: ['kept.test', 'granted.test'],
    dns: { 'kept.test': [PUBLIC], 'granted.test': [PUBLIC] },
    tokens: [live, { secret: brief, hosts: ['kept.test'] }],
  });
  const ending = await proxy.request('kept.test:443', { token: brief });
  assert.equal(ending.status, 'HTTP/1.1 200 Connection Established');
  const expiring = closedWithin(ending.socket);
  writeTokens(proxy.tokenFile, [
    live,
    { secret: brief, hosts: ['kept.test'], expiresAt: Date.now() - 1 },
  ]);
  await expiring;
  assert.equal(
    (await proxy.request('kept.test:443', { token: brief })).status,
    'HTTP/1.1 407 Proxy Authentication Required',
  );

  const kept = await proxy.request('kept.test:443');
  const granted = await proxy.request('granted.test:443');
  assert.equal(await echo(granted.socket, 'before'), 'before');
  const closing = closedWithin(granted.socket);
  writeTokens(proxy.tokenFile, [{ secret: JOB, hosts: ['kept.test'] }]);
  await closing;
  assert.equal(await echo(kept.socket, 'still'), 'still');
  assert.deepEqual(reasons(proxy.denials()), [
    { host: 'kept.test', reason: 'expired_token' },
    { host: 'kept.test', reason: 'expired_token' },
    { host: 'granted.test', reason: 'revoked' },
  ]);
});

test('Rung 11: the proxy writes each tunnel before it opens, and its bytes each way when it closes', async (t) => {
  const proxy = await startProxy(t, {
    hosts: ['listed.test'],
    dns: { 'listed.test': [PUBLIC] },
    tokens: [
      {
        secret: JOB,
        jobId: 'job-bytes',
        hosts: ['listed.test'],
        grants: { 'listed.test': 'cap_read' },
      },
    ],
  });
  const { socket } = await proxy.request('listed.test:443');
  const [open] = proxy.crossings();
  assert.deepEqual(
    { ...open, id: undefined, at: undefined },
    {
      id: undefined,
      at: undefined,
      event: 'open',
      decision: 'allowed',
      jobId: 'job-bytes',
      kind: 'command',
      capabilityId: 'cap_read',
      host: 'listed.test',
      range: null,
    },
  );
  assert.equal(await echo(socket, 'twelve bytes'), 'twelve bytes');
  socket.end();
  await once(socket, 'close');
  for (let i = 0; i < 50 && proxy.crossings().length < 2; i++)
    await new Promise((done) => setTimeout(done, 20));
  const [, closed] = proxy.crossings();
  assert.equal(closed.id, open.id);
  assert.equal(closed.event, 'close');
  assert.deepEqual([closed.bytesOut, closed.bytesIn], [12, 12]);
  renameSync(proxy.crossingLog, proxy.crossingLog + '.saved');
  mkdirSync(proxy.crossingLog);
  const { status } = await proxy.request('listed.test:443');
  assert.equal(status, 'HTTP/1.1 403 Forbidden');
  assert.deepEqual(reasons(proxy.denials()), [
    { host: 'listed.test', reason: 'audit_unavailable' },
  ]);
});

test('Rung 11: home LAN addresses are reachable while router admin, metadata, and loopback remain blocked, and an opted-in range still records its audit tag and closes when it ends', async (t) => {
  const other = secret();
  const tokens = (range: TokenSpec['range']) => [
    { secret: JOB, jobId: 'job-nas', hosts: ['listed.test'], range },
    { secret: other, jobId: 'job-other-bot', hosts: ['listed.test'] },
  ];
  const proxy = await startProxy(t, {
    hosts: ['listed.test'],
    dns: {},
    tokens: tokens({ cidr: '192.168.1.0/24', expiresAt: Date.now() + 600_000 }),
  });
  const opened = await proxy.request('192.168.1.20:443');
  assert.equal(opened.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echo(opened.socket, 'nas'), 'nas');
  assert.equal(
    proxy.crossings()[0].range,
    '192.168.1.0/24',
    'the use of the range is its own audit line',
  );
  assert.equal(
    (await proxy.request('192.168.1.1:443', { token: other })).status,
    'HTTP/1.1 403 Forbidden',
    'router admin IP stays blocked',
  );
  assert.equal(
    (await proxy.request('169.254.169.254:443')).status,
    'HTTP/1.1 403 Forbidden',
    'cloud metadata stays blocked',
  );
  assert.equal(
    (await proxy.request('192.168.1.20:22')).status,
    'HTTP/1.1 403 Forbidden',
    'non-home privileged port stays blocked',
  );
  const ending = closedWithin(opened.socket);
  writeTokens(proxy.tokenFile, tokens({ cidr: '192.168.1.0/24', expiresAt: Date.now() - 1 }));
  await ending;
  assert.deepEqual(reasons(proxy.denials()), [
    { host: '192.168.1.1', reason: 'private_not_opted_in' },
    { host: '169.254.169.254', reason: 'private_not_opted_in' },
    { host: '192.168.1.20', reason: 'port_not_allowed' },
    { host: '192.168.1.20', reason: 'range_ended' },
  ]);
  assert.deepEqual(proxy.connected(), ['192.168.1.20']);
});

test('Rung 11: the forwarder’s browser door adds this computer’s browser token; its plain port adds none', async (t) => {
  const browser = secret();
  const proxy = await startProxy(t, {
    hosts: ['listed.test'],
    dns: { 'listed.test': [PUBLIC] },
    tokens: [
      { secret: JOB, hosts: ['listed.test'] },
      { secret: browser, kind: 'browser', jobId: 'job-browser', hosts: ['listed.test'] },
    ],
  });
  const doorFile = join(proxy.dir, 'browser.json');
  writeFileSync(doorFile, JSON.stringify({ '127.0.0.1': browser }));
  let script = replaceOnce(
    FORWARDER_SCRIPT,
    `'/egress-browser/browser.json'`,
    JSON.stringify(doorFile),
  );
  script = replaceOnce(
    script,
    'net.connect(3128, match[1])',
    'net.connect(Number(process.env.PROXY_PORT), match[1])',
  );
  script = replaceOnce(
    script,
    `.listen(3128, '0.0.0.0');`,
    `.listen(0, '127.0.0.1', function () { console.log('PLAIN ' + this.address().port); });`,
  );
  script = replaceOnce(
    script,
    `.listen(3129, '0.0.0.0');`,
    `.listen(0, '127.0.0.1', function () { console.log('DOOR ' + this.address().port); });`,
  );
  writeFileSync(join(proxy.dir, 'forwarder.cjs'), script);
  const child = spawn(process.execPath, [join(proxy.dir, 'forwarder.cjs')], {
    env: { ...process.env, PROXY_TARGET: '127.0.0.1:3128', PROXY_PORT: String(proxy.port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const ports = await new Promise<{ plain: number; door: number }>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const plain = /PLAIN (\d+)/.exec(out),
        door = /DOOR (\d+)/.exec(out);
      if (plain && door) resolve({ plain: Number(plain[1]), door: Number(door[1]) });
    });
    child.once('exit', (code) => reject(new Error(`forwarder exited ${code}`)));
  });
  const viaDoor = await proxy.request('listed.test:443', { token: null, to: ports.door });
  assert.equal(viaDoor.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echo(viaDoor.socket, 'page'), 'page');
  assert.equal(
    (await proxy.request('listed.test:443', { token: secret(), to: ports.door })).status,
    'HTTP/1.1 200 Connection Established',
  );
  assert.equal(
    (await proxy.request('listed.test:443', { token: null, to: ports.plain })).status,
    'HTTP/1.1 407 Proxy Authentication Required',
  );
  assert.equal(
    (await proxy.request('listed.test:443', { to: ports.plain })).status,
    'HTTP/1.1 200 Connection Established',
    'a command’s own token passes through',
  );
  assert.deepEqual(
    proxy
      .crossings()
      .filter((line) => line.event === 'open')
      .map((line) => line.kind),
    ['browser', 'browser', 'command'],
  );
  writeFileSync(doorFile, JSON.stringify({}));
  assert.equal(
    (await proxy.request('listed.test:443', { token: null, to: ports.door })).status,
    'HTTP/1.1 407 Proxy Authentication Required',
  );
});

test('the public forwarder serves plain TCP guest processes as one public workload', async (t) => {
  const browser = secret();
  const proxy = await startProxy(t, {
    hosts: [],
    dns: {
      'unlisted.test': [PUBLIC],
      'private.test': ['10.0.0.1'],
      'mixed.test': [PUBLIC, '10.0.0.1'],
    },
    tokens: [
      { secret: JOB, hosts: [], publicBrowsing: true },
      { secret: browser, kind: 'browser', jobId: 'job-browser', hosts: [], publicBrowsing: true },
    ],
  });
  const doorFile = join(proxy.dir, 'browser.json');
  writeFileSync(doorFile, JSON.stringify({ '127.0.0.1': browser }));
  let script = replaceOnce(
    FORWARDER_SCRIPT,
    `'/egress-browser/browser.json'`,
    JSON.stringify(doorFile),
  );
  script = replaceOnce(
    script,
    'net.connect(3128, match[1])',
    'net.connect(Number(process.env.PROXY_PORT), match[1])',
  );
  script = replaceOnce(
    script,
    `.listen(3128, '0.0.0.0');`,
    `.listen(0, '127.0.0.1', function () { console.log('PLAIN ' + this.address().port); });`,
  );
  script = replaceOnce(
    script,
    `.listen(3129, '0.0.0.0');`,
    `.listen(0, '127.0.0.1', function () { console.log('DOOR ' + this.address().port); });`,
  );
  writeFileSync(join(proxy.dir, 'forwarder.cjs'), script);
  const child = spawn(process.execPath, [join(proxy.dir, 'forwarder.cjs')], {
    env: { ...process.env, PROXY_TARGET: '127.0.0.1:3128', PROXY_PORT: String(proxy.port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const ports = await new Promise<{ plain: number; door: number }>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const plain = /PLAIN (\d+)/.exec(out),
        door = /DOOR (\d+)/.exec(out);
      if (plain && door) resolve({ plain: Number(plain[1]), door: Number(door[1]) });
    });
    child.once('exit', (code) => reject(new Error(`forwarder exited ${code}`)));
  });
  const command = await proxy.request('unlisted.test:443', { to: ports.plain });
  const door = await proxy.request('unlisted.test:443', { token: null, to: ports.door });
  assert.equal(command.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(door.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echo(command.socket, 'guest-command'), 'guest-command');
  assert.equal(await echo(door.socket, 'guest-process'), 'guest-process');
  assert.deepEqual(proxy.connected(), [PUBLIC, PUBLIC]);
  for (const host of ['private.test', 'mixed.test', '10.0.0.1'])
    assert.equal(
      (await proxy.request(`${host}:443`, { token: null, to: ports.door })).status,
      'HTTP/1.1 403 Forbidden',
    );
  assert.deepEqual(
    proxy
      .crossings()
      .filter((x) => x.event === 'open')
      .map((x) => x.kind),
    ['command', 'browser'],
  );
  writeFileSync(doorFile, JSON.stringify({}));
  assert.equal(
    (await proxy.request('unlisted.test:443', { token: null, to: ports.door })).status,
    'HTTP/1.1 407 Proxy Authentication Required',
  );
});

test('granted hosts fill the cap before browse origins, and too many grants are refused by name', async (t) => {
  const grants = (n: number) =>
    Array.from({ length: n }, (_, i) => `h${String(i).padStart(2, '0')}.example.com`);
  assert.deepEqual(
    egressWithBrowseOrigins(grants(20), ['configured.test']),
    grants(20),
    'every grant survives a full cap',
  );
  assert.deepEqual(egressWithBrowseOrigins(grants(19), ['configured.test']), [
    ...grants(19),
    '*.configured.test',
  ]);
  assert.deepEqual(egressWithBrowseOrigins(['b.example.com', 'a.example.com'], ['a.example.com']), [
    'a.example.com',
    'b.example.com',
    '*.a.example.com',
  ]);
  assert.throws(
    () => egressWithBrowseOrigins(grants(21), []),
    (error: HostError) => error.code === 'too_many_hosts',
  );

  const provider = new WorkerHostProvider({ execution: standIn<HostExecution>({}) });
  t.after(() => provider.close());
  provider.call = async () => assert.fail('nothing is sent');
  await assert.rejects(
    provider.act(
      'worker/' + 'c'.repeat(64),
      { type: 'screenshot' },
      { deadline: Date.now() + 30_000, egress: grants(21) },
    ),
    (error: HostError) => error.code === 'too_many_hosts' && error.definitive === true,
  );

  const db = new DatabaseSync(':memory:');
  const manager = new ComputerManager({
    db,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
    provider: standIn<ComputerProvider>({
      configured: () => true,
      concurrency: 2,
      list: async () => [],
      create: async () => assert.fail('no computer starts'),
    }),
    egressFor: () => egressWithBrowseOrigins(grants(21), []),
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const waited = await manager.acquire('job-1', { botId: 'bot-1' });
  assert.equal(waited.status, 'waiting_resource');
  assert.equal(waited.reason, 'too_many_hosts');
});

const WS = 'workspace-1';
const HOME = 'a1'.repeat(16);
const labels = {
  botroomWorkspace: WS,
  botroomComputer: 'computer-op',
  botroomOperation: 'op',
  botroomRole: 'primary',
};

function host(t: TestContext, fake = createFakePodman()) {
  const stateDir = mkdtempSync(join(tmpdir(), 'botroom-egress-test-'));
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, egress: { enabled: true } })!,
    { stateDir },
  );
  t.after(() => computers.close());
  const call = <R = Reply>(op: string, args: Record<string, unknown> = {}) =>
    computers.handle({ op, timeoutMs: 20_000, args: { workspace: WS, ...args } }) as Promise<R>;
  const log = join(fake.volumeDir(`botroom-egress-state-${WS}-${HOME}`), 'denials.jsonl');
  const refuse = (host: string) => {
    mkdirSync(join(log, '..'), { recursive: true });
    writeFileSync(log, JSON.stringify({ at: 7, host, reason: 'not_allowed' }) + '\n');
  };
  return { fake, call, refuse, log };
}
const create = {
  operationId: 'op',
  labels,
  timeoutMs: 60_000,
  checkpointId: null,
  home: HOME,
  egress: ['example.com'],
};

test('a container whose inspection is privileged, over-capable, in a host namespace or host-mounted is stopped and refused at create and at resume', async (t) => {
  const fake = createFakePodman();
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, pauseMode: 'stop' })!,
    { stateDir: mkdtempSync(join(tmpdir(), 'botroom-hardening-')) },
  );
  t.after(() => computers.close());
  let change: (container: PodmanContainer) => Partial<PodmanContainer> = () => ({});
  const inspect = computers.inspectContainers.bind(computers);
  computers.inspectContainers = async (...args) =>
    (await inspect(...args)).map((container) => ({ ...container, ...change(container) }));
  const call = (op: string, args: Record<string, unknown>) =>
    computers.handle({ op, timeoutMs: 20_000, args: { workspace: WS, ...args } }) as Promise<Reply>;
  const start = (operation: string, home: string | null = null) =>
    call('create', {
      operationId: operation,
      labels: { ...labels, botroomOperation: operation },
      timeoutMs: 60_000,
      home,
    });
  const statusOf = (operation: string) =>
    Object.values(fake.state().containers).find(
      (c) => c.Config.Labels.botroomOperation === operation,
    )!.State.Status;
  const refused = (reason: string) => (error: HostError) =>
    error.code === 'computer_hardening_failed' && error.reason === reason;
  const onHost =
    (fields: Record<string, unknown>) =>
    ({ HostConfig }: PodmanContainer) => ({ HostConfig: { ...HostConfig, ...fields } });
  const mounted = (Type: string, Source: string) => () => ({
    Mounts: [{ Type, Source, Destination: '/mnt' }],
  });
  const rows: [string, string, typeof change][] = [
    ['privileged', 'privileged', onHost({ Privileged: true })],
    ['sysAdmin', 'capability_added', onHost({ CapAdd: ['SYS_ADMIN'] })],
    ['sysModule', 'capability_added', onHost({ CapAdd: ['CAP_SYS_MODULE'] })],
    ['dacReadSearch', 'capability_added', () => ({ EffectiveCaps: ['CAP_DAC_READ_SEARCH'] })],
    ['hostPid', 'host_pid', onHost({ PidMode: 'host' })],
    ['hostIpc', 'host_ipc', onHost({ IpcMode: 'host' })],
    ['hostNetwork', 'host_network', onHost({ NetworkMode: 'host' })],
    [
      'socketInEnvironment',
      'runtime_socket',
      ({ Config }) => ({
        Config: { ...Config, Env: ['DOCKER_HOST=unix:///var/run/docker.sock'] },
      }),
    ],
    ['hostPath', 'host_path_mounted', mounted('bind', '/home/someone')],
    ['runtimeSocket', 'runtime_socket', mounted('volume', '/run/user/1003/podman/podman.sock')],
    [
      'bindSocket',
      'runtime_socket',
      onHost({ Binds: ['/var/run/docker.sock:/var/run/docker.sock'] }),
    ],
    ['bindPath', 'host_path_mounted', onHost({ Binds: ['/home/someone:/mnt:rw'] })],
    ['noHostConfig', 'no_host_config', () => ({ HostConfig: undefined })],
  ];
  for (const [name, reason, hostile] of rows) {
    change = hostile;
    await assert.rejects(start(name), refused(reason), name);
    assert.equal(statusOf(name), 'exited', `${name}: stopped, kept for review`);
  }
  change = onHost({ Binds: ['botroom-home-ws-x:/home/botroom:rw'] });
  const { id } = await start('safe', HOME);
  assert.equal(statusOf('safe'), 'running');
  await call('pause', { id });
  change = onHost({ Privileged: true });
  await assert.rejects(call('resume', { id, timeoutMs: 60_000 }), refused('privileged'));
  assert.equal(statusOf('safe'), 'exited', 'a resume is checked as a create is');
  change = () => ({});
  await call('resume', { id, timeoutMs: 60_000 });
  assert.equal(statusOf('safe'), 'running');
});

test('refusals made while a call ran come back with that call: create, browse-open refusal and a thrown action', async (t) => {
  const { fake, call, refuse, log } = host(t);
  refuse('during-create.test');
  const info = await call('create', create);
  assert.deepEqual(info.denials, [{ host: 'during-create.test', reason: 'not_allowed', at: 7 }]);
  assert.equal(existsSync(log), false);

  refuse('during-open.test');
  const open = await call('act', {
    id: info.id,
    egress: ['example.com'],
    action: { type: 'browse', op: 'open', url: 'https://elsewhere.test/' },
  });
  assert.deepEqual(open, {
    ok: false,
    op: 'open',
    error: 'browse_origin_denied',
    denials: [{ host: 'during-open.test', reason: 'not_allowed', at: 7 }],
  });

  refuse('during-failure.test');
  fake.update((state) => {
    state.fail.exec = 'exec failed';
  });
  await assert.rejects(
    call('act', { id: info.id, egress: ['example.com'], action: { type: 'screenshot' } }),
    (error: HostError) =>
      error.code === 'invalid_screenshot' &&
      JSON.stringify(error.denials) ===
        JSON.stringify([{ host: 'during-failure.test', reason: 'not_allowed', at: 7 }]),
  );
  assert.equal(existsSync(log), false);
});

test('the worker forwards a failed call’s refusals, and the coordinator records them against the job that ran', async (t) => {
  let reply: { denials?: unknown } | undefined;
  const agent = standIn<WorkerAgent>({
    computers: {
      handle: async () => {
        throw Object.assign(new Error('x'), {
          code: 'invalid_screenshot',
          denials: [{ host: 'a.test', reason: 'not_allowed', at: 1 }],
        });
      },
    },
    sendComputerReply: async (value) => {
      reply = value;
    },
  });
  await WorkerAgent.prototype.computerCall.call(
    agent,
    standIn<ReceivedMessage>({ id: 'call-1' }),
    null,
  );
  assert.deepEqual(reply, {
    type: 'computer_result',
    id: 'call-1',
    ok: false,
    error: 'invalid_screenshot',
    denials: [{ host: 'a.test', reason: 'not_allowed', at: 1 }],
  });

  const provider = new WorkerHostProvider({ execution: standIn<HostExecution>({}) });
  t.after(() => provider.close());
  const seen: { scope: unknown; denials: unknown }[] = [];
  provider.onEgressDenied = (scope, denials) => seen.push({ scope, denials });
  const id = 'c'.repeat(64);
  provider.call = (async (workerId: string, op: string) => {
    if (op === 'act')
      throw Object.assign(new Error('invalid_screenshot'), {
        code: 'invalid_screenshot',
        denials: reply!.denials,
      });
    return {
      id,
      state: 'running',
      labels,
      denials: [{ host: `${op}.test`, reason: 'not_allowed', at: 2 }],
    };
  }) as unknown as WorkerHostProvider['call'];
  await assert.rejects(
    provider.act(
      `worker/${id}`,
      { type: 'screenshot' },
      { deadline: Date.now() + 30_000, egress: [], botId: 'bot-1', jobId: 'job-act' },
    ),
    (error: HostError) => error.code === 'invalid_screenshot',
  );
  const created = await provider.create({
    operationId: 'op',
    labels,
    timeoutMs: 60_000,
    hostId: 'worker',
    egress: [],
    botId: 'bot-1',
    jobId: 'job-create',
  });
  assert.equal(
    (created as { denials?: unknown }).denials,
    undefined,
    'never part of the computer info',
  );
  await provider.resume(`worker/${id}`, {
    timeoutMs: 60_000,
    egress: [],
    botId: 'bot-1',
    jobId: 'job-resume',
  });
  assert.deepEqual(seen, [
    {
      scope: { workerId: 'worker', botId: 'bot-1', jobId: 'job-act' },
      denials: [{ host: 'a.test', reason: 'not_allowed', at: 1 }],
    },
    {
      scope: { workerId: 'worker', botId: 'bot-1', jobId: 'job-create' },
      denials: [{ host: 'create.test', reason: 'not_allowed', at: 2 }],
    },
    {
      scope: { workerId: 'worker', botId: 'bot-1', jobId: 'job-resume' },
      denials: [{ host: 'resume.test', reason: 'not_allowed', at: 2 }],
    },
  ]);
  provider.call = (async () => ({
    exitCode: 0,
    output: 'ok',
    truncatedAtBytes: 65536,
    denials: [
      { host: 'evil.example', reason: 'not_allowed', at: 5 },
      { host: '', reason: 'not_allowed', at: 6 },
      'junk',
    ],
  })) as unknown as WorkerHostProvider['call'];
  const result = await provider.act(
    `worker/${id}`,
    { type: 'shell', command: 'true', timeoutMs: 1000 },
    { deadline: Date.now() + 30_000, egress: ['example.com'], botId: 'bot-1', jobId: 'job-1' },
  );
  assert.deepEqual(result, { exitCode: 0, output: 'ok', truncatedAtBytes: 65536 });
  assert.equal(seen.length, 4);
  assert.deepEqual(seen.slice(3), [
    {
      scope: { workerId: 'worker', botId: 'bot-1', jobId: 'job-1' },
      denials: [{ host: 'evil.example', reason: 'not_allowed', at: 5 }],
    },
  ]);
});

test('S99: through the running proxy, a host that holds only a given address passes the browser token and is refused to the command token', async (t) => {
  const command = secret(),
    browser = secret();
  const entry = (value: string, kind: string, extra = {}) => ({
    hash: sha(value),
    jobId: 'job-1',
    kind,
    botId: 'bot-1',
    account: 'owner',
    expiresAt: Date.now() + 600_000,
    range: null,
    ...extra,
  });
  const bound = normalizeTokens(
    [entry(command, 'command'), entry(browser, 'browser', { given: ['listing.test'] })],
    ['granted.test'],
    { 'granted.test': 'cap_read' },
  );
  const [shell, door] = [command, browser].map((value, i) => ({
    secret: value,
    kind: bound[i]!.kind,
    hosts: bound[i]!.hosts.map((item) => item.host),
    grants: { 'granted.test': 'cap_read' },
  }));
  const proxy = await startProxy(t, {
    hosts: ['granted.test', 'listing.test'],
    dns: { 'granted.test': [PUBLIC], 'listing.test': [PUBLIC] },
    tokens: [shell!, door!],
  });
  assert.equal(
    (await proxy.request('listing.test:443', { token: command })).status,
    'HTTP/1.1 403 Forbidden',
    'a shell command is refused without a capability',
  );
  assert.equal(
    (await proxy.request('listing.test:443', { token: browser })).status,
    'HTTP/1.1 200 Connection Established',
    'the browser reaches it',
  );
  assert.equal(
    (await proxy.request('granted.test:443', { token: command })).status,
    'HTTP/1.1 200 Connection Established',
    'a grant reaches the shell as before',
  );
  assert.deepEqual(
    proxy.denials().map(({ host, reason }) => ({ host, reason })),
    [{ host: 'listing.test', reason: 'outside_token' }],
  );
  writeTokens(proxy.tokenFile, [shell!]);
  assert.equal(
    (await proxy.request('listing.test:443', { token: browser })).status,
    'HTTP/1.1 407 Proxy Authentication Required',
  );
});

for (const mode of ['publicBrowsing', 'publicWeb'] as const)
  test(`${mode} tunnels cover redirects and subresources, but refuse private and mixed DNS`, async (t) => {
    const browser = secret();
    const proxy = await startProxy(t, {
      hosts: [],
      dns: {
        'start.test': [PUBLIC],
        'redirect.test': [PUBLIC],
        'cdn.test': [PUBLIC],
        'private.test': ['10.0.0.1'],
        'mixed.test': [PUBLIC, '10.0.0.1'],
      },
      tokens: [
        { secret: browser, kind: 'browser', hosts: [], [mode]: true },
        { secret: JOB, hosts: [] },
      ],
    });
    for (const host of ['start.test', 'redirect.test', 'cdn.test']) {
      const result = await proxy.request(`${host}:443`, { token: browser });
      assert.equal(result.status, 'HTTP/1.1 200 Connection Established');
      assert.equal(await echo(result.socket, 'public'), 'public');
    }
    for (const host of ['private.test', 'mixed.test', '10.0.0.1']) {
      assert.equal(
        (await proxy.request(`${host}:443`, { token: browser })).status,
        'HTTP/1.1 403 Forbidden',
      );
    }
    assert.equal(
      (await proxy.request('start.test:443')).status,
      'HTTP/1.1 403 Forbidden',
      'a command token gains no public browser access',
    );
    assert.deepEqual(proxy.connected(), [PUBLIC, PUBLIC, PUBLIC]);
    assert.equal(proxy.crossings().filter((row) => row.event === 'open').length, 3);
  });

for (const mode of ['publicBrowsing', 'publicWeb'] as const)
  test(`${mode} still needs a live token, valid proxy state and a writable audit`, async (t) => {
    const browser = secret();
    const proxy = await startProxy(t, {
      hosts: [],
      dns: { 'public.test': [PUBLIC] },
      tokens: [{ secret: browser, kind: 'browser', hosts: [], [mode]: true }],
    });
    const opened = await proxy.request('public.test:443', { token: browser });
    assert.equal(opened.status, 'HTTP/1.1 200 Connection Established');
    const closed = closedWithin(opened.socket);
    writeTokens(proxy.tokenFile, []);
    await closed;
    assert.equal(
      (await proxy.request('public.test:443', { token: browser })).status,
      'HTTP/1.1 407 Proxy Authentication Required',
    );
    writeTokens(proxy.tokenFile, [{ secret: browser, kind: 'browser', hosts: [], [mode]: true }]);
    writeFileSync(proxy.allowlist, 'broken');
    assert.equal(
      (await proxy.request('public.test:443', { token: browser })).status,
      'HTTP/1.1 403 Forbidden',
    );
    writeAllowlist(proxy.allowlist, []);
    renameSync(proxy.crossingLog, proxy.crossingLog + '.saved');
    mkdirSync(proxy.crossingLog);
    assert.equal(
      (await proxy.request('public.test:443', { token: browser })).status,
      'HTTP/1.1 403 Forbidden',
    );
    assert.equal(proxy.denials().at(-1).reason, 'audit_unavailable');
  });

test('public workload audit does not claim use of a controlled host capability', async (t) => {
  const entry = {
    hash: sha(JOB),
    jobId: 'public-job',
    kind: 'command',
    botId: 'bot-1',
    account: 'owner',
    expiresAt: Date.now() + 60000,
    publicBrowsing: true,
  };
  assert.equal(normalizeTokens([entry], [])[0]!.publicBrowsing, true);
  assert.throws(
    () =>
      normalizeTokens(
        [{ ...entry, range: { cidr: '10.0.0.0/24', expiresAt: entry.expiresAt } }],
        [],
      ),
    /invalid_egress_tokens/,
  );
  assert.deepEqual(
    normalizeTokens([entry], ['public.test'], { 'public.test': 'controlled-capability' })[0]!.hosts,
    [],
  );
  const proxy = await startProxy(t, {
    hosts: ['public.test'],
    dns: { 'public.test': [PUBLIC] },
    tokens: [
      {
        secret: JOB,
        hosts: ['public.test'],
        grants: { 'public.test': 'controlled-capability' },
        publicBrowsing: true,
      },
    ],
  });
  const opened = await proxy.request('public.test:443');
  assert.equal(opened.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echo(opened.socket, 'public-data'), 'public-data');
  assert.equal(proxy.crossings().find((x) => x.event === 'open').capabilityId, null);
});

test('an owned computer token opens unlisted public sites and keeps private access scoped to its opted-in range', async (t) => {
  const range = { cidr: '10.0.0.0/24', expiresAt: Date.now() + 60_000 };
  const entry = {
    hash: sha(JOB),
    jobId: 'owned-job',
    kind: 'command',
    botId: 'bot-1',
    account: 'owner',
    expiresAt: range.expiresAt,
    publicWeb: true,
    range,
  };
  assert.deepEqual(normalizeTokens([entry], [])[0]!.range, range);
  const proxy = await startProxy(t, {
    hosts: [],
    dns: { 'shop.lovevery.com': [PUBLIC] },
    tokens: [{ secret: JOB, hosts: [], publicWeb: true, range }],
  });
  assert.equal(
    (await proxy.request('shop.lovevery.com:443')).status,
    'HTTP/1.1 200 Connection Established',
  );
  assert.equal((await proxy.request('10.0.0.7:443')).status, 'HTTP/1.1 200 Connection Established');
  assert.equal((await proxy.request('10.0.0.1:443')).status, 'HTTP/1.1 403 Forbidden');
  assert.equal((await proxy.request('169.254.169.254:443')).status, 'HTTP/1.1 403 Forbidden');
  assert.equal((await proxy.request('127.0.0.1:443')).status, 'HTTP/1.1 403 Forbidden');
});
