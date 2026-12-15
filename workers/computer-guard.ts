import { randomBytes, randomUUID } from 'node:crypto';
import { BlockList, connect, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { ISOLATED_NETWORK, pastaNetworkWith } from './computer-host.ts';
import type { AddressInfo, Socket } from 'node:net';
import type { PodmanHost } from './computer-host.ts';

export type GuardReason = (typeof GUARD_REASONS)[number];
export type ControlOutcome = { address: string; outcome: string };
export type GuardAnswer =
  | {
      contained: true;
      form: 'no_network' | 'guard';
      paths?: string[];
      targets?: string[];
      checkedAt: number;
    }
  | {
      contained: false;
      reason: GuardReason;
      path?: string;
      reached?: string[];
      controls?: ControlOutcome[];
      checkedAt: number;
    };
export type GuardDial = (address: string, port: number, nonce: string) => Promise<string>;
export type GuardOptions = {
  targets?: string[];
  interfaces?: Record<string, InterfaceEntry[] | null | undefined> | null;
  now?: () => number;
  dial?: GuardDial;
  pauseMs?: number;
};
type InterfaceEntry = { internal?: unknown; family?: unknown; address?: unknown };
type Listener = { port: number; seen: Set<string>; close(): Promise<void> };
type GuardPath = { path: string; network: string };

export const GUARD_REASONS = Object.freeze([
  'guard_open',
  'guard_unprovable',
  'guard_probe_failed',
  'guard_stale',
] as const);

const PROBE_GUEST = '-a,198.18.0.2,-n,24,-g,198.18.0.1';
const PASTA_GATEWAY = '198.18.0.1';
const PROXY_HOST_GATEWAY = '169.254.1.2';
const LOOPBACK_TARGET = '127.0.0.1';
const PRIVATE_V4 = new BlockList();
for (const [address, bits] of [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
] as const)
  PRIVATE_V4.addSubnet(address, bits, 'ipv4');
const MAX_TARGETS = 4;
const CONTROL_MS = 10_000;
const PROBE_MAX_SECONDS = 12;
const LISTENER_IDLE_MS = 15_000;
const CONTROL_TRIES = 3;
const CONTROL_PAUSE_MS = 500;
const NONCE = /^GET \/([0-9a-f]{32}) /;

export function privateAddresses(
  interfaces: Record<string, InterfaceEntry[] | null | undefined> | null = networkInterfaces(),
): string[] {
  const found: string[] = [];
  for (const list of Object.values(interfaces ?? {})) {
    for (const entry of list ?? []) {
      if (
        entry?.internal ||
        (entry?.family !== 'IPv4' && entry?.family !== 4) ||
        typeof entry.address !== 'string'
      )
        continue;
      if (PRIVATE_V4.check(entry.address, 'ipv4') && !found.includes(entry.address))
        found.push(entry.address);
    }
  }
  return found.slice(0, MAX_TARGETS);
}

async function listen(): Promise<Listener> {
  const seen = new Set<string>();
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.setTimeout(LISTENER_IDLE_MS, () => socket.destroy());
    let text = '';
    socket.on('data', (chunk) => {
      text += chunk.toString('latin1');
      const match = NONCE.exec(text);
      if (match) {
        seen.add(match[1]!);
        socket.end('HTTP/1.1 204 No Content\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      } else if (text.length > 256 || text.includes('\n')) socket.destroy();
    });
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(0, '0.0.0.0', done);
  });
  return {
    port: (server.address() as AddressInfo).port,
    seen,
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}

export function control(address: string, port: number, nonce: string): Promise<string> {
  return new Promise<string>((done) => {
    const socket = connect({ host: address, port });
    const finish: (outcome: string) => void = (outcome) => {
      socket.destroy();
      done(outcome);
    };
    socket.setTimeout(CONTROL_MS, () => finish('timeout'));
    socket.once('error', (error) => finish((error as NodeJS.ErrnoException).code ?? 'error'));
    socket.once('connect', () => socket.write(`GET /${nonce} HTTP/1.1\r\nHost: probe\r\n\r\n`));
    socket.resume();
    socket.once('end', () => finish('answered'));
    socket.once('close', () => finish('closed'));
  });
}

const nonce = () => randomBytes(16).toString('hex');

async function selfCheck(
  targets: string[],
  listener: Listener,
  dial: GuardDial,
  pauseMs: number,
): Promise<{ reachable: string[]; controls: ControlOutcome[] }> {
  let controls: ControlOutcome[] = [];
  for (let attempt = 0; attempt < CONTROL_TRIES; attempt++) {
    if (attempt) await new Promise((done) => setTimeout(done, pauseMs));
    const sent = targets.map((address) => ({ address, nonce: nonce() }));
    const outcomes = await Promise.all(
      sent.map((item) => dial(item.address, listener.port, item.nonce)),
    );
    const reachable = sent
      .filter((item) => listener.seen.has(item.nonce))
      .map((item) => item.address);
    if (reachable.length) return { reachable, controls: [] };
    controls = sent.map((item, index) => ({
      address: item.address,
      outcome: outcomes[index] ?? 'no_answer',
    }));
  }
  return { reachable: [], controls };
}

function paths(host: PodmanHost): GuardPath[] {
  const { config } = host;
  const out: GuardPath[] = [];
  if (config.network === 'isolated')
    out.push({
      path: 'isolated',
      network: pastaNetworkWith(host.isolatedNetwork ?? ISOLATED_NETWORK, PROBE_GUEST),
    });
  if (config.egress?.enabled) out.push({ path: 'proxy', network: config.egress.externalNetwork });
  return out;
}

async function probe(host: PodmanHost, network: string, urls: string[]): Promise<boolean> {
  const name = `botroom-guard-probe-${randomUUID().slice(0, 8)}`;
  const result = await host.run(
    [
      'run',
      '--rm',
      '--pull=never',
      `--name=${name}`,
      `--network=${network}`,
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--memory=256m',
      '--pids-limit=64',
      '--label=botroomGuardProbe=1',
      '--entrypoint=curl',
      host.config.image,
      '-Z',
      '-s',
      '--connect-timeout',
      '3',
      '-m',
      String(PROBE_MAX_SECONDS),
      '-w',
      '%{url_effective} %{exitcode}\\n',
      ...urls.flatMap((url) => ['-o', '/dev/null', url]),
    ],
    { limitMs: 30_000, maxBytes: 16_384 },
  );
  if (result.timedOut) await host.run(['rm', '--force', name], { limitMs: 10_000 }).catch(() => {});
  const lines = result.stdout.toString('utf8').split('\n');
  return !result.timedOut && urls.every((url) => lines.some((line) => line.startsWith(`${url} `)));
}

export async function assertGuard(
  host: PodmanHost,
  {
    targets,
    interfaces,
    now = Date.now,
    dial = control,
    pauseMs = CONTROL_PAUSE_MS,
  }: GuardOptions = {},
): Promise<GuardAnswer> {
  const ways = paths(host);
  if (!ways.length) return { contained: true, form: 'no_network', checkedAt: now() };
  const explicitTargets = targets !== undefined;
  const discovered = explicitTargets ? targets : privateAddresses(interfaces);
  const loopbackFallback = !explicitTargets && discovered.length === 0;
  const checkTargets = loopbackFallback ? [LOOPBACK_TARGET] : discovered;
  if (!checkTargets.length)
    return { contained: false, reason: 'guard_unprovable', checkedAt: now() };
  const listener = await listen();
  try {
    const { reachable, controls } = await selfCheck(checkTargets, listener, dial, pauseMs);
    if (!reachable.length)
      return { contained: false, reason: 'guard_unprovable', controls, checkedAt: now() };
    for (const way of ways) {
      const probeAddresses = loopbackFallback
        ? [way.path === 'isolated' ? PASTA_GATEWAY : PROXY_HOST_GATEWAY]
        : reachable;
      const sent = probeAddresses.map((address) => ({ address, nonce: nonce() }));
      const urls = sent.map((item) => `http://${item.address}:${listener.port}/${item.nonce}`);
      let stale = false;
      const ran = await probe(host, way.network, urls).catch((error) => {
        stale = error?.code === 'guard_stale';
        return false;
      });
      const reached = sent
        .filter((item) => listener.seen.has(item.nonce))
        .map((item) => item.address);
      if (reached.length)
        return {
          contained: false,
          reason: 'guard_open',
          path: way.path,
          reached,
          checkedAt: now(),
        };
      if (stale)
        return { contained: false, reason: 'guard_stale', path: way.path, checkedAt: now() };
      if (!ran)
        return { contained: false, reason: 'guard_probe_failed', path: way.path, checkedAt: now() };
    }
    return {
      contained: true,
      form: 'guard',
      paths: ways.map((way) => way.path),
      targets: reachable,
      checkedAt: now(),
    };
  } finally {
    await listener.close();
  }
}

function selfCheckDetail({
  controls,
  checkedAt,
}: {
  controls?: ControlOutcome[];
  checkedAt: number;
}): string {
  if (!controls?.length) return '';
  return ` (${controls.map((item) => `${item.address} ${item.outcome}`).join(', ')}) at ${new Date(checkedAt).toISOString()}`;
}

export function describeContainment(name: string, answer: GuardAnswer): string {
  if (answer.contained && answer.form === 'no_network')
    return `${name}: bot computers here have no network.`;
  if (answer.contained) {
    const how =
      answer.paths?.length && answer.targets?.length
        ? ` A probe on ${answer.paths.join(' and ')} could not reach ${answer.targets.join(', ')}.`
        : '';
    return `${name}: guard proven.${how} Offering computer:host.`;
  }
  const where = answer.path ? ` on ${answer.path}` : '';
  const detail =
    answer.reason === 'guard_open'
      ? `a probe${where} reached ${(answer.reached ?? []).join(', ')}`
      : answer.reason === 'guard_unprovable'
        ? `this worker cannot reach any private address of its own${selfCheckDetail(answer)}, so a refusal proves nothing`
        : answer.reason === 'guard_stale'
          ? "the guard has not reloaded since this account's user manager last started, so its rule names a cgroup that is gone"
          : `the probe${where} did not run`;
  return `${name}: not contained (${answer.reason}): ${detail}. Not offering computer:host.`;
}
