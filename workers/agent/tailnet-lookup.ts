import { lookup as dnsLookup } from 'node:dns';
import { Resolver } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import type { LookupFunction } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';

export const TAILSCALE_MAGIC_DNS_V4 = '100.100.100.100';
export const TAILSCALE_MAGIC_DNS_V6 = 'fd7a:115c:a1e0::53';
const MAGIC_DNS_TIMEOUT_MS = 1500;

export type TailnetLookupFallback = {
  hostname: string;
  osAddresses: string[];
  tailnetAddresses: string[];
};

export type TailnetLookupDeps = {
  osLookup?: LookupFunction;
  magicDnsResolve?: (hostname: string, family: 0 | 4 | 6) => Promise<LookupAddress[]>;
  hasTailscale?: () => boolean;
  onFallback?: (event: TailnetLookupFallback) => void;
};

export function isTailnetHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return normalized.endsWith('.ts.net') && normalized.length > '.ts.net'.length;
}

function expandIPv6(address: string): number[] | null {
  const withoutZone = address.split('%')[0]?.toLowerCase() ?? '';
  if (!isIPv6(withoutZone) || withoutZone.includes('.')) return null;
  const halves = withoutZone.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right].map((part) =>
    parseInt(part, 16),
  );
  return groups.length === 8 && groups.every((value) => Number.isInteger(value) && value >= 0)
    ? groups
    : null;
}

export function isTailscaleAddress(address: string): boolean {
  if (isIPv4(address)) {
    if (address === TAILSCALE_MAGIC_DNS_V4) return false;
    const parts = address.split('.').map(Number);
    return parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
  }
  const groups = expandIPv6(address);
  if (!groups) return false;
  if (groups[0] !== 0xfd7a || groups[1] !== 0x115c || groups[2] !== 0xa1e0) return false;
  return !(
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 0x0053
  );
}

function tailscaleFamilies(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): {
  v4: boolean;
  v6: boolean;
} {
  let v4 = false;
  let v6 = false;
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal || !isTailscaleAddress(entry.address)) continue;
      if (isIPv4(entry.address)) v4 = true;
      else v6 = true;
    }
  }
  return { v4, v6 };
}

export function hasLocalTailscaleInterface(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): boolean {
  const { v4, v6 } = tailscaleFamilies(interfaces);
  return v4 || v6;
}

export async function resolveViaMagicDns(
  hostname: string,
  family: 0 | 4 | 6 = 0,
  servers?: string[],
): Promise<LookupAddress[]> {
  const chosen =
    servers ??
    (() => {
      const { v4, v6 } = tailscaleFamilies();
      const list: string[] = [];
      if (v4) list.push(TAILSCALE_MAGIC_DNS_V4);
      if (v6) list.push(TAILSCALE_MAGIC_DNS_V6);
      return list.length ? list : [TAILSCALE_MAGIC_DNS_V4];
    })();
  const resolver = new Resolver({ timeout: MAGIC_DNS_TIMEOUT_MS, tries: 1 });
  resolver.setServers(chosen);
  const queries: Promise<LookupAddress[]>[] = [];
  if (family !== 6) {
    queries.push(
      resolver
        .resolve4(hostname)
        .then((list) =>
          list.filter(isTailscaleAddress).map((address): LookupAddress => ({ address, family: 4 })),
        )
        .catch(() => []),
    );
  }
  if (family !== 4) {
    queries.push(
      resolver
        .resolve6(hostname)
        .then((list) =>
          list.filter(isTailscaleAddress).map((address): LookupAddress => ({ address, family: 6 })),
        )
        .catch(() => []),
    );
  }
  const results = await Promise.all(queries);
  const seen = new Set<string>();
  const merged: LookupAddress[] = [];
  for (const list of results) {
    for (const entry of list) {
      if (seen.has(entry.address)) continue;
      seen.add(entry.address);
      merged.push(entry);
    }
  }
  return merged;
}

function normalizeFamily(family: number | string | undefined): 0 | 4 | 6 {
  if (family === 4 || family === 'IPv4') return 4;
  if (family === 6 || family === 'IPv6') return 6;
  return 0;
}

function lookupAll(
  osLookup: LookupFunction,
  hostname: string,
  options: LookupAllOptions,
): Promise<{ addresses: LookupAddress[]; error: NodeJS.ErrnoException | null }> {
  return new Promise((resolve) => {
    osLookup(hostname, options, (error, addressOrList, family) => {
      if (error) {
        resolve({ addresses: [], error });
        return;
      }
      if (Array.isArray(addressOrList)) {
        resolve({ addresses: addressOrList, error: null });
        return;
      }
      if (typeof addressOrList === 'string') {
        resolve({
          addresses: [{ address: addressOrList, family: family === 6 ? 6 : 4 }],
          error: null,
        });
        return;
      }
      resolve({ addresses: [], error: null });
    });
  });
}

function deliver(
  callback: Parameters<LookupFunction>[2],
  all: boolean,
  addresses: LookupAddress[],
  fallbackError: NodeJS.ErrnoException | null,
  hostname: string,
) {
  if (!addresses.length) {
    const error =
      fallbackError ??
      Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
        code: 'ENOTFOUND',
        hostname,
      });
    callback(error, '', 0);
    return;
  }
  if (all) {
    (callback as (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void)(
      null,
      addresses,
    );
    return;
  }
  const first = addresses[0]!;
  callback(null, first.address, first.family);
}

export function createTailnetLookup({
  osLookup = dnsLookup,
  magicDnsResolve = resolveViaMagicDns,
  hasTailscale = hasLocalTailscaleInterface,
  onFallback,
}: TailnetLookupDeps = {}): LookupFunction {
  return (hostname, options, callback) => {
    const parsed: LookupOneOptions | LookupAllOptions =
      typeof options === 'number' ? { family: options } : (options ?? {});
    const family = normalizeFamily(parsed.family);
    const all = parsed.all === true;
    if (!isTailnetHost(hostname) || !hasTailscale()) {
      osLookup(hostname, parsed, callback);
      return;
    }
    const queryOptions: LookupAllOptions = {
      ...parsed,
      all: true,
      verbatim: parsed.verbatim ?? true,
      ...(family ? { family } : {}),
    };
    void (async () => {
      const { addresses: raw, error } = await lookupAll(osLookup, hostname, queryOptions);
      const filtered = family ? raw.filter((entry) => entry.family === family) : raw;
      const tailnet = filtered.filter((entry) => isTailscaleAddress(entry.address));
      if (tailnet.length > 0) {
        deliver(callback, all, tailnet, null, hostname);
        return;
      }
      const magic = await magicDnsResolve(hostname, family).catch(() => [] as LookupAddress[]);
      if (magic.length > 0) {
        onFallback?.({
          hostname,
          osAddresses: filtered.map((entry) => entry.address),
          tailnetAddresses: magic.map((entry) => entry.address),
        });
        deliver(callback, all, magic, null, hostname);
        return;
      }
      deliver(callback, all, filtered, error, hostname);
    })();
  };
}
