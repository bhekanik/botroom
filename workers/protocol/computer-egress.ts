import { ComputerError } from './computer-actions.ts';
import { exactHttpsHost, privateHost } from './computer-browse.ts';

export const MAX_EGRESS_HOSTS = 20;

export type TokenKind = (typeof TOKEN_KINDS)[number];
export type TokenRange = { cidr: string; expiresAt: number };
export type EgressToken = {
  hash: string;
  jobId: string;
  kind: TokenKind;
  botId: string | null;
  account: string;
  expiresAt: number;
  given?: string[];
  publicBrowsing?: boolean;
  publicWeb?: boolean;
  range: TokenRange | null;
};
export type EgressTokenInput = {
  hash?: unknown;
  jobId?: unknown;
  kind?: unknown;
  botId?: unknown;
  account?: unknown;
  expiresAt?: unknown;
  given?: unknown;
  publicBrowsing?: unknown;
  publicWeb?: unknown;
  range?: { cidr?: unknown; expiresAt?: unknown } | null;
};
export type BoundHost = { host: string; capabilityId: string | null };
export type BoundToken = {
  hash: string;
  jobId: string;
  kind: TokenKind;
  botId: string | null;
  account: string;
  expiresAt: number;
  publicBrowsing?: true;
  publicWeb?: true;
  hosts: BoundHost[];
  range: TokenRange | null;
};
type DoorEntry = { given?: unknown } | null | undefined;

export function normalizeEgress(value: unknown, maxHosts = MAX_EGRESS_HOSTS): string[] {
  if (!Array.isArray(value) || !Number.isInteger(maxHosts) || maxHosts < 0)
    throw new ComputerError('invalid_egress');
  if (value.length > maxHosts) throw new ComputerError('too_many_hosts');
  const hosts = (value as unknown[]).map((entry) => {
    if (typeof entry !== 'string') throw new ComputerError('invalid_egress');
    const host = entry.trim().toLowerCase();
    const exact = host.startsWith('*.') ? host.slice(2) : host;
    if (
      !exactHttpsHost(exact) ||
      privateHost(exact) ||
      (host !== exact && !host.startsWith('*.'))
    ) {
      throw new ComputerError('invalid_egress');
    }
    return host;
  });
  return [...new Set(hosts)].sort();
}

export function egressWithBrowseOrigins(egress: unknown, browseOrigins: unknown = []): string[] {
  const hosts = normalizeEgress(egress);
  if (!Array.isArray(browseOrigins)) throw new ComputerError('invalid_egress');
  const origins: string[] = [];
  for (const value of browseOrigins as unknown[]) {
    if (typeof value !== 'string' || !value.trim()) throw new ComputerError('invalid_egress');
    const origin = value.trim().toLowerCase();
    if (origin.startsWith('*.')) origins.push(origin);
    else if (origin.startsWith('.')) origins.push(`*.${origin.slice(1)}`);
    else origins.push(origin, `*.${origin}`);
  }
  const extra = normalizeEgress(origins, 100).filter((host) => !hosts.includes(host));
  return [...hosts, ...extra].slice(0, MAX_EGRESS_HOSTS);
}

export const TOKEN_KINDS = Object.freeze(['command', 'browser'] as const);
const MAX_TOKENS = 32;
const HASH = /^[0-9a-f]{64}$/;
const ID = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  !/[\0-\x1f\x7f]/.test(value);
export const TOKEN_SECRET = /^[A-Za-z0-9_-]{43}$/;

export function normalizeDoorHosts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_EGRESS_HOSTS)
    throw new ComputerError('invalid_egress_tokens');
  let hosts: string[];
  try {
    hosts = normalizeEgress(value);
  } catch {
    throw new ComputerError('invalid_egress_tokens');
  }
  if (hosts.some((host) => host.startsWith('*.'))) throw new ComputerError('invalid_egress_tokens');
  return hosts;
}

export function fitDoorHosts<const Tokens extends readonly DoorEntry[]>(
  tokens: Tokens,
  hosts: Iterable<string>,
  max = MAX_EGRESS_HOSTS,
): { -readonly [Index in keyof Tokens]: Tokens[Index] } {
  const used = new Set(hosts);
  return tokens.map((entry) => {
    if (!Array.isArray(entry?.given)) return entry;
    const fit: string[] = [];
    for (const host of entry.given) {
      if (used.has(host)) {
        fit.push(host);
        continue;
      }
      if (used.size >= max) continue;
      used.add(host);
      fit.push(host);
    }
    return { ...entry, given: fit };
  }) as { -readonly [Index in keyof Tokens]: Tokens[Index] };
}

export function normalizeTokens(
  value: unknown,
  hosts: readonly string[],
  grants: unknown = {},
): BoundToken[] {
  if (
    !Array.isArray(value) ||
    value.length > MAX_TOKENS ||
    !Array.isArray(hosts) ||
    !grants ||
    typeof grants !== 'object'
  )
    throw new ComputerError('invalid_egress_tokens');
  const bound: BoundHost[] = hosts.map((host) => {
    const capabilityId = Object.hasOwn(grants, host)
      ? (grants as Record<string, unknown>)[host]
      : null;
    if (capabilityId !== null && !ID(capabilityId))
      throw new ComputerError('invalid_egress_tokens');
    return { host, capabilityId };
  });
  return (value as EgressTokenInput[]).map((entry) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.hash !== 'string' ||
      !HASH.test(entry.hash) ||
      !ID(entry.jobId) ||
      !(TOKEN_KINDS as readonly unknown[]).includes(entry.kind) ||
      !Number.isSafeInteger(entry.expiresAt) ||
      (entry.botId !== null && !ID(entry.botId)) ||
      !ID(entry.account)
    )
      throw new ComputerError('invalid_egress_tokens');
    if (entry.publicWeb !== undefined && typeof entry.publicWeb !== 'boolean')
      throw new ComputerError('invalid_egress_tokens');
    if (entry.publicBrowsing !== undefined && typeof entry.publicBrowsing !== 'boolean')
      throw new ComputerError('invalid_egress_tokens');
    if (entry.publicBrowsing === true && entry.range != null)
      throw new ComputerError('invalid_egress_tokens');
    let range: TokenRange | null = null;
    if (entry.range != null) {
      if (typeof entry.range !== 'object' || !Number.isSafeInteger(entry.range.expiresAt))
        throw new ComputerError('invalid_egress_tokens');
      range = {
        cidr: normalizePrivateRange(entry.range.cidr),
        expiresAt: entry.range.expiresAt as number,
      };
    }
    let door: string[] = [];
    if (entry.given != null) {
      if (entry.kind !== 'browser' && (!Array.isArray(entry.given) || entry.given.length))
        throw new ComputerError('invalid_egress_tokens');
      door =
        entry.kind === 'browser'
          ? normalizeDoorHosts(entry.given).filter((host) => !hosts.includes(host))
          : [];
    }
    return {
      hash: entry.hash as string,
      jobId: entry.jobId,
      kind: entry.kind as TokenKind,
      botId: entry.botId,
      account: entry.account,
      expiresAt: entry.expiresAt as number,
      ...(entry.publicBrowsing === true ? { publicBrowsing: true } : {}),
      ...(entry.publicWeb === true ? { publicWeb: true } : {}),
      hosts:
        entry.publicBrowsing === true
          ? []
          : [...bound, ...door.map((host) => ({ host, capabilityId: null }))],
      range,
    };
  });
}

export const PRIVATE_BLOCKS = Object.freeze([
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
] as const);
const MIN_PREFIX = 16;
const ipv4: (address: string) => number | null = (address) => {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (
    !parts ||
    parts.slice(1).some((part) => Number(part) > 255 || (part.length > 1 && part.startsWith('0')))
  )
    return null;
  return parts.slice(1).reduce((sum, part) => sum * 256 + Number(part), 0);
};
const dotted: (value: number) => string = (value) =>
  [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');

export function normalizePrivateRange(value: unknown): string {
  const match = typeof value === 'string' ? /^([0-9.]{7,15})\/(\d{1,2})$/.exec(value.trim()) : null;
  const start = match ? ipv4(match[1]!) : null;
  const bits = match ? Number(match[2]) : NaN;
  if (start === null || !Number.isInteger(bits) || bits < MIN_PREFIX || bits > 32)
    throw new ComputerError('invalid_private_range');
  const size = 2 ** (32 - bits);
  const network = Math.floor(start / size) * size;
  const inside = PRIVATE_BLOCKS.some(([base, prefix]) => {
    const from = ipv4(base) as number,
      span = 2 ** (32 - prefix);
    return prefix <= bits && network >= from && network + size <= from + span;
  });
  if (!inside) throw new ComputerError('invalid_private_range');
  return `${dotted(network)}/${bits}`;
}
