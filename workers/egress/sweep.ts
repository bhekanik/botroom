import { isIP } from 'node:net';
import type { EgressConfig, EgressContainer, EgressHost } from './records.ts';

type PodmanNetwork = {
  name?: unknown;
  Name?: unknown;
  labels?: { botroomEgressWorkspace?: unknown; botroomEgress?: unknown } | null;
  Labels?: { botroomEgressWorkspace?: unknown; botroomEgress?: unknown } | null;
};

const HOME = /^[0-9a-f]{32}$/;
const TOKEN = /^[A-Za-z0-9._-]{1,128}$/;
const CONTAINER_ID = /^[0-9a-f]{64}$/;
const PROXY_ENV = /^HTTPS_PROXY=http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):3128$/;
const LIVE_GUEST_STATES = new Set(['running', 'paused']);
const NETWORK_IN_USE = /in use|being used|no such/i;
const CONTAINER_GONE_OR_REMOVING = /no such container|being removed/i;

export const STUCK_REMOVING_MS = 30_000;

const stuckRemovingByHost = new WeakMap<EgressHost, Map<string, number>>();

const unavailable = () =>
  Object.assign(new Error('egress_unavailable'), {
    name: 'ComputerHostError',
    code: 'egress_unavailable',
    definitive: true,
  });

export function stuckRemovingMap(host: EgressHost): Map<string, number> {
  let map = stuckRemovingByHost.get(host);
  if (!map) {
    map = new Map();
    stuckRemovingByHost.set(host, map);
  }
  return map;
}

export function expectedProxyIp(container: EgressContainer | null | undefined): string | null {
  for (const entry of container?.Config?.Env ?? []) {
    if (typeof entry !== 'string') continue;
    const match = PROXY_ENV.exec(entry);
    if (match && isIP(match[1]!) === 4) return match[1]!;
  }
  return null;
}

export function networkAddress(container: EgressContainer | undefined, network: string): string {
  const address = container?.NetworkSettings?.Networks?.[network]?.IPAddress;
  if (typeof address !== 'string' || !isIP(address) || address === '0.0.0.0' || address === '::')
    throw unavailable();
  return address;
}

function optionalNetworkAddress(
  container: EgressContainer | undefined,
  network: string,
): string | null {
  const address = container?.NetworkSettings?.Networks?.[network]?.IPAddress;
  if (typeof address !== 'string' || !isIP(address) || address === '0.0.0.0' || address === '::')
    return null;
  return address;
}

async function listWorkspaceGuests(
  host: EgressHost,
  workspace: string,
  deadline?: number,
): Promise<EgressContainer[]> {
  const ids = (
    await host.podman(
      ['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=botroomWorkspace=${workspace}`],
      { deadline },
    )
  )
    .split('\n')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!ids.length) return [];
  if (ids.some((id) => !CONTAINER_ID.test(id))) throw unavailable();
  return (await host.inspectContainers(ids, deadline)).filter(
    (container) =>
      container.Config?.Labels?.botroomWorkspace === workspace &&
      !container.Config?.Labels?.botroomEgressRole &&
      LIVE_GUEST_STATES.has(String(container.State?.Status ?? '')),
  );
}

export async function hasLiveGuest(
  host: EgressHost,
  workspace: string,
  network: string,
  deadline?: number,
): Promise<boolean> {
  try {
    const guests = await listWorkspaceGuests(host, workspace, deadline);
    return guests.some((guest) => Boolean(guest.NetworkSettings?.Networks?.[network]));
  } catch {
    return true;
  }
}

function collectLiveKeys(workspace: string, guests: EgressContainer[]): Map<string, Set<string>> {
  const liveByKey = new Map<string, Set<string>>();
  const prefix = `botroom-egress-${workspace}-`;
  const add = (key: string, ip: string | null) => {
    let ips = liveByKey.get(key);
    if (!ips) {
      ips = new Set();
      liveByKey.set(key, ips);
    }
    if (ip) ips.add(ip);
  };
  for (const guest of guests) {
    const ip = expectedProxyIp(guest);
    const home = guest.Config?.Labels?.botroomEgressHome;
    if (typeof home === 'string' && HOME.test(home)) add(`${workspace}-${home}`, ip);
    for (const net of Object.keys(guest.NetworkSettings?.Networks ?? {})) {
      if (net.startsWith(prefix)) {
        const suffix = net.slice(prefix.length);
        if (HOME.test(suffix)) add(`${workspace}-${suffix}`, ip);
      }
    }
  }
  return liveByKey;
}

function pairMatchesLive(
  group: EgressContainer[],
  key: string,
  externalNetwork: string,
  liveIps: Set<string>,
): boolean {
  if (!liveIps.size) return false;
  const proxies = group.filter((c) => c.Config?.Labels?.botroomEgressRole === 'proxy');
  const forwarders = group.filter((c) => c.Config?.Labels?.botroomEgressRole === 'forwarder');
  if (proxies.length !== 1 || forwarders.length !== 1 || group.length !== 2) return false;
  const [proxy] = proxies;
  const [forwarder] = forwarders;
  if (proxy!.State?.Status !== 'running' || forwarder!.State?.Status !== 'running') return false;
  const proxyExternalIp = optionalNetworkAddress(proxy, externalNetwork);
  const forwarderInternalIp = optionalNetworkAddress(forwarder, `botroom-egress-${key}`);
  if (!proxyExternalIp || !forwarderInternalIp) return false;
  if (!liveIps.has(forwarderInternalIp)) return false;
  if (
    Array.isArray(forwarder!.Config?.Env) &&
    !forwarder!.Config.Env.includes(`PROXY_TARGET=${proxyExternalIp}:3128`)
  )
    return false;
  return true;
}

async function removeStaleContainers(
  host: EgressHost,
  stale: EgressContainer[],
  deadline?: number,
): Promise<void> {
  const normal = stale.filter((container) => container.State?.Status !== 'removing');
  const removing = stale.filter((container) => container.State?.Status === 'removing');
  if (normal.length) {
    const batch = await host.run(
      ['rm', '--force', '--time=5', ...normal.map((container) => container.Id)],
      { deadline },
    );
    if (batch.timedOut) throw unavailable();
    if (batch.code !== 0) {
      for (const container of normal) {
        const single = await host.run(['rm', '--force', '--time=5', container.Id], { deadline });
        if (single.timedOut) throw unavailable();
        if (single.code !== 0 && !CONTAINER_GONE_OR_REMOVING.test(single.stderr))
          throw unavailable();
      }
    }
  }
  const stuck = stuckRemovingMap(host);
  for (const container of removing) {
    const result = await host.run(['rm', '--force', '--time=5', container.Id], { deadline });
    if (result.timedOut) throw unavailable();
    if (result.code !== 0 && !/no such container/i.test(result.stderr)) {
      stuck.set(container.Id, host.now() + STUCK_REMOVING_MS);
      host.logError?.(
        `egress sweep skipped container ${container.Id.slice(0, 12)} stuck in removing state`,
      );
    }
  }
}

export async function sweepWorkspaceEgress(
  host: EgressHost,
  workspace: string,
  deadline?: number,
): Promise<void> {
  if (!TOKEN.test(workspace)) throw unavailable();
  const guests = await listWorkspaceGuests(host, workspace, deadline);
  const liveByKey = collectLiveKeys(workspace, guests);
  const ids = (
    await host.podman(
      [
        'ps',
        '--all',
        '--quiet',
        '--no-trunc',
        '--filter',
        `label=botroomEgressWorkspace=${workspace}`,
      ],
      { deadline },
    )
  )
    .split('\n')
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.some((id) => !CONTAINER_ID.test(id))) throw unavailable();
  const containers = await host.inspectContainers(ids, deadline);
  const mine = containers.filter(
    (container) =>
      container.Config?.Labels?.botroomEgressWorkspace === workspace &&
      typeof container.Config?.Labels?.botroomEgress === 'string' &&
      container.Config.Labels.botroomEgress,
  );
  const grouped = new Map<string, EgressContainer[]>();
  for (const container of mine) {
    const key = container.Config!.Labels!.botroomEgress as string;
    const list = grouped.get(key) ?? [];
    list.push(container);
    grouped.set(key, list);
  }
  const externalNetwork = (host.config.egress as EgressConfig | null)?.externalNetwork ?? 'podman';
  const keptKeys = new Set<string>();
  const stale: EgressContainer[] = [];
  for (const [key, group] of grouped) {
    const liveIps = liveByKey.get(key);
    if (liveIps && pairMatchesLive(group, key, externalNetwork, liveIps)) {
      keptKeys.add(key);
    } else {
      stale.push(...group);
    }
  }
  if (stale.length) await removeStaleContainers(host, stale, deadline);
  const text = await host.podman(['network', 'ls', '--format', 'json'], {
    deadline,
    maxBytes: 1024 * 1024,
  });
  let networks: unknown;
  try {
    networks = JSON.parse(text);
  } catch {
    throw unavailable();
  }
  if (!Array.isArray(networks)) throw unavailable();
  for (const network of networks as PodmanNetwork[]) {
    const labels = network?.labels ?? network?.Labels ?? {};
    const name = network.name ?? network.Name;
    if (
      labels.botroomEgressWorkspace === workspace &&
      typeof labels.botroomEgress === 'string' &&
      typeof name === 'string'
    ) {
      if (keptKeys.has(labels.botroomEgress) || liveByKey.has(labels.botroomEgress)) continue;
      const removed = await host.run(['network', 'rm', name], { deadline });
      if (removed.timedOut || (removed.code !== 0 && !NETWORK_IN_USE.test(removed.stderr)))
        throw unavailable();
    }
  }
}
