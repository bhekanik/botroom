import { BlockList, isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import type { LookupFunction } from 'node:net';
import type { ConnectionOptions } from 'node:tls';

type Fetch = typeof globalThis.fetch;
export type ServerAddress = { baseUrl: string; reachVia?: string | null };
export type ServerTransport = { fetch: Fetch; close: () => Promise<void>; key: string };
type ServerAnswer = { status: number; headers: { get(name: string): string | null } };
export type ServerFailure = {
  response?: ServerAnswer;
  error?: unknown;
  baseUrl: string;
  reachVia?: string | null;
  path: string;
  subject?: string;
};
type CauseChain = { code?: unknown; cause?: CauseChain } | null | undefined;

const PRIVATE_OR_LOCAL_ADDRESSES = (() => {
  const list = new BlockList();
  list.addSubnet('127.0.0.0', 8, 'ipv4');
  list.addSubnet('10.0.0.0', 8, 'ipv4');
  list.addSubnet('172.16.0.0', 12, 'ipv4');
  list.addSubnet('192.168.0.0', 16, 'ipv4');
  list.addSubnet('100.64.0.0', 10, 'ipv4');
  list.addAddress('::1', 'ipv6');
  list.addSubnet('fc00::', 7, 'ipv6');
  return list;
})();

const BLOCKED_METADATA_ADDRESSES = (() => {
  const list = new BlockList();
  list.addSubnet('0.0.0.0', 8, 'ipv4');
  list.addSubnet('169.254.0.0', 16, 'ipv4');
  list.addAddress('::', 'ipv6');
  list.addSubnet('fe80::', 10, 'ipv6');
  list.addAddress('fd00:ec2::254', 'ipv6');
  return list;
})();

const LOCAL_HOST_SUFFIX = /\.(?:local|lan|home|internal|ts\.net)$/i;

function configuredHomeDomains(): string[] {
  const raw = process.env.BOTROOM_HOME_DOMAINS;
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/^\.+|\.+$/g, ''),
    )
    .filter((entry) => entry.length > 0 && /^[a-z0-9.-]+$/.test(entry));
}

function isLocalOrPrivateAddress(address: string): boolean {
  const clean = address.replace(/^\[(.*)\]$/, '$1');
  const family = isIP(clean);
  if (!family) return false;
  const kind = family === 6 ? 'ipv6' : 'ipv4';
  if (BLOCKED_METADATA_ADDRESSES.check(clean, kind)) return false;
  return PRIVATE_OR_LOCAL_ADDRESSES.check(clean, kind);
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (clean === 'localhost' || LOCAL_HOST_SUFFIX.test(clean)) return true;
  if (configuredHomeDomains().some((domain) => clean === domain || clean.endsWith(`.${domain}`)))
    return true;
  return isLocalOrPrivateAddress(clean);
}

export function checkBaseUrl(
  value: unknown,
  what: string,
  { keepVersion = false, example = 'speech' }: { keepVersion?: boolean; example?: string } = {},
): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(`Enter your ${what}’s address, like https://${example}.example.com.`);
  if (value.length > 500) throw new Error('That address is too long.');
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a full address starting with https://.');
  }
  if (url.username || url.password)
    throw new Error('Leave the username and password out of the address.');
  if (url.protocol === 'http:' && !isLocalOrPrivateHost(url.hostname))
    throw new Error(
      'Use https for public servers. Plain http is only allowed for loopback, LAN, or Tailscale hosts.',
    );
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('Enter a full address starting with https://.');
  if (url.search || url.hash) throw new Error('Leave any ?query or #fragment out of the address.');
  const trimmed = url.pathname.replace(/\/+$/, '');
  const path = keepVersion ? trimmed : trimmed.replace(/\/(v1|api)$/, '');
  return `${url.protocol}//${url.host}${path}`;
}
function causeCode(error: unknown): string | null {
  for (let cause = error as CauseChain, depth = 0; cause && depth < 5; cause = cause.cause, depth++)
    if (typeof cause.code === 'string') return cause.code;
  return null;
}
const hostOf = (value: string) => {
  try {
    return new URL(value).hostname;
  } catch {
    return 'that server';
  }
};

export function explainFailure(failure: ServerFailure & { response?: undefined }): string;
export function explainFailure(failure: ServerFailure): string | null;
export function explainFailure({
  response,
  error,
  baseUrl,
  reachVia,
  path,
  subject = 'the server',
}: ServerFailure): string | null {
  if (response) {
    const status = response.status;
    if (status >= 300 && status < 400) {
      let target = '';
      try {
        const host = new URL(response.headers.get('location') ?? '', baseUrl).host;
        if (host && host.length <= 100) target = ` to ${host}`;
      } catch {}
      return `The server redirected${target} instead of answering. The address is probably mistyped: check the spelling.`;
    }
    if (status === 404)
      return `Nothing at ${path} on that server. Is ${subject} running there, and is this its address?`;
    if (status === 401 || status === 403) return 'The server needs sign-in or refused the request.';
    return null;
  }
  const code = causeCode(error) ?? '';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID')
    return `The server’s certificate isn’t for ${hostOf(baseUrl)}. Check the address.`;
  if (/^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|ERR_TLS|ERR_SSL)/.test(code))
    return 'The server’s certificate isn’t trusted.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return `Couldn’t find ${hostOf(baseUrl)}. Check the spelling.`;
  return `Couldn’t reach ${subject} at ${baseUrl}${reachVia ? ` through ${reachVia}` : ''}. Can’t reach it from the Botroom server. Check the address and that the computer is online. If it’s on a private network, add its IP under Reach it through.`;
}

export function checkReachVia(value: unknown, baseUrl?: string | null): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new Error('“Reach it through” must be an IP address.');
  const address = value.trim().replace(/^\[(.*)\]$/, '$1');
  if (!address) return null;
  if (!isIP(address)) throw new Error('“Reach it through” must be an IP address, like 100.64.0.1.');
  if (baseUrl && new URL(baseUrl).protocol === 'http:' && !isLocalOrPrivateAddress(address))
    throw new Error(
      'A plain http address can only be reached through a loopback, LAN, or Tailscale IP. Use https to reach a public address.',
    );
  return address;
}

export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address);
  return (_hostname, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options?.all;
    if (all) done(null, [{ address, family }]);
    else done(null, address, family);
  };
}

export function createTransport({
  baseUrl,
  reachVia,
  tls = {},
}: ServerAddress & { tls?: ConnectionOptions }): ServerTransport {
  checkReachVia(reachVia, baseUrl);
  const agent = new Agent({
    connect: { ...tls, ...(reachVia ? { lookup: pinnedLookup(reachVia) } : {}) },
    connections: 8,
  });
  return {
    fetch: ((url, init = {}) =>
      undiciFetch(url, { ...init, dispatcher: agent })) as typeof undiciFetch as unknown as Fetch,
    close: () => agent.close().catch(() => {}),
    key: `${baseUrl}\0${reachVia ?? ''}`,
  };
}
