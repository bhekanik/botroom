import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';
import { WORKSPACE_OWNER, required } from '../access/index.ts';
import { isHomeHost } from '../tools/index.ts';
import { MAX_RULE_HOSTS } from '../trust/index.ts';
import type { CapabilityScope, Confidentiality } from '../trust/index.ts';
import { expiriesFor } from './grant-expiry.ts';
import type {
  StoredCapability,
  CapabilityRow,
  ScopeInput,
  CapabilityOffer,
} from './policy-records.ts';
import { TOOL_SINKS, connectorReadsOn } from './tool-sinks.ts';
import type { Crossing } from './tool-sinks.ts';

export const decodeCapability = (row: StoredCapability | undefined): CapabilityRow | undefined =>
  row && { ...row, scope: JSON.parse(row.scope) as CapabilityScope };
export const capabilityAccount = (value: unknown): string => {
  const account = required(value, 'Account', 202);
  if (account !== WORKSPACE_OWNER && !/^account:.{1,200}$/.test(account))
    throw new Error('Invalid capability account.');
  return account;
};
const validWorkItem = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;
const validPathPrefix = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith('/') &&
  value.length <= 200 &&
  !value.includes('\0') &&
  !value.split('/').includes('..');
const validTargetHost = (value: unknown): boolean => {
  if (typeof value !== 'string' || !value || value.length > 260) return false;
  if (exactHttpsHost(value) || isHomeHost(value)) return true;
  let url: URL;
  try {
    url = new URL(`http://${value}`);
  } catch {
    return false;
  }
  if (url.host.toLowerCase() !== value.toLowerCase() || !url.port) return false;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const hostname = url.hostname.toLowerCase();
  return exactHttpsHost(hostname) || isHomeHost(hostname);
};
export function capabilityReadScope(input: ScopeInput): CapabilityScope {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) =>
        !['hosts', 'methods', 'pathPrefix', 'allowQuery', 'tools', 'workItem', 'address'].includes(
          key,
        ),
    )
  )
    throw new Error('Invalid net.read capability scope.');
  if (
    input.address !== undefined &&
    (typeof input.address !== 'string' ||
      input.address.length > 2000 ||
      !/^https:\/\//.test(input.address))
  )
    throw new Error('Invalid read address.');
  if (input.workItem !== undefined && !validWorkItem(input.workItem))
    throw new Error('Invalid task for this capability.');
  if (
    !Array.isArray(input.hosts) ||
    !input.hosts.length ||
    input.hosts.length > MAX_RULE_HOSTS ||
    !input.hosts.every(validTargetHost)
  )
    throw new Error('Choose one to three exact HTTPS or local host names.');
  const typedPost =
    Array.isArray(input.tools) &&
    input.tools.length > 0 &&
    input.tools.every(
      (name) =>
        TOOL_SINKS[name]?.sink === 'net.read' &&
        TOOL_SINKS[name].ownAccount === true &&
        TOOL_SINKS[name].methods.includes('POST'),
    );
  if (
    !Array.isArray(input.methods) ||
    !input.methods.length ||
    !input.methods.every(
      (method) => ['GET', 'HEAD'].includes(method) || (method === 'POST' && typedPost),
    )
  )
    throw new Error(
      'Read capabilities allow GET/HEAD, or the declared transport of a fixed typed read.',
    );
  if (input.pathPrefix !== undefined && !validPathPrefix(input.pathPrefix))
    throw new Error('Invalid read path prefix.');
  if (input.allowQuery !== undefined && typeof input.allowQuery !== 'boolean')
    throw new Error('Invalid query permission.');
  if (
    input.tools !== undefined &&
    (!Array.isArray(input.tools) ||
      !input.tools.length ||
      !input.tools.every((tool) => connectorReadsOn(input.hosts as string[]).includes(tool)))
  ) {
    throw new Error('Name connector reads that read only this grant’s hosts.');
  }
  return {
    hosts: [...new Set(input.hosts)].sort(),
    methods: [...new Set(input.methods)].sort(),
    ...(input.pathPrefix !== undefined ? { pathPrefix: input.pathPrefix } : {}),
    ...(input.allowQuery !== undefined ? { allowQuery: input.allowQuery } : {}),
    ...(input.tools !== undefined ? { tools: [...new Set(input.tools)].sort() } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.workItem !== undefined ? { workItem: input.workItem } : {}),
  };
}
function capabilitySendScope(input: ScopeInput): CapabilityScope {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) =>
        !['recipients', 'hosts', 'methods', 'pathPrefix', 'maxBytes', 'workItem'].includes(key),
    )
  )
    throw new Error('Invalid net.send capability scope.');
  if (input.workItem !== undefined && !validWorkItem(input.workItem))
    throw new Error('Invalid task for this capability.');
  const email = (value: unknown): boolean =>
    typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  const host = (value: unknown): boolean =>
    validTargetHost(value) ||
    (typeof value === 'string' && value.startsWith('*.') && exactHttpsHost(value.slice(2)));
  if (
    input.recipients !== undefined &&
    (!Array.isArray(input.recipients) || !input.recipients.length || !input.recipients.every(email))
  )
    throw new Error('Choose exact email recipients.');
  if (
    input.hosts !== undefined &&
    (!Array.isArray(input.hosts) ||
      !input.hosts.length ||
      input.hosts.length > MAX_RULE_HOSTS ||
      !input.hosts.every(host))
  )
    throw new Error('Choose exact HTTPS hosts or *. host patterns.');
  if (!input.recipients && !input.hosts)
    throw new Error('A send capability needs a recipient or host.');
  if (
    input.methods !== undefined &&
    (!Array.isArray(input.methods) ||
      !input.methods.length ||
      !input.methods.every((method) => ['POST', 'PUT', 'PATCH', 'DELETE', 'SEND'].includes(method)))
  )
    throw new Error('Send methods must be POST, PUT, PATCH, DELETE or SEND.');
  if (
    input.maxBytes !== undefined &&
    (!Number.isSafeInteger(input.maxBytes) || (input.maxBytes as number) < 0)
  )
    throw new Error('maxBytes must be non-negative.');
  if (
    input.pathPrefix !== undefined &&
    (!input.hosts || input.recipients || !validPathPrefix(input.pathPrefix))
  )
    throw new Error('Invalid send path prefix.');
  return {
    ...(input.recipients !== undefined ? { recipients: [...new Set(input.recipients)] } : {}),
    ...(input.hosts !== undefined ? { hosts: [...new Set(input.hosts)].sort() } : {}),
    ...(input.methods !== undefined ? { methods: [...new Set(input.methods)].sort() } : {}),
    ...(input.pathPrefix !== undefined ? { pathPrefix: input.pathPrefix } : {}),
    ...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes as number } : {}),
    ...(input.workItem !== undefined ? { workItem: input.workItem } : {}),
  };
}
export const capabilityScope = (sink: string, input: ScopeInput): CapabilityScope =>
  sink === 'net.read' ? capabilityReadScope(input) : capabilitySendScope(input);
export function capabilityOfferFor(
  crossing: Crossing | null | undefined,
  dataClass: Confidentiality,
): CapabilityOffer | null {
  if (!crossing || crossing.opaque || crossing.grantable === false) return null;
  let scope: CapabilityScope;
  const path =
    crossing.grantPathPrefix !== undefined ? { pathPrefix: crossing.grantPathPrefix } : {};
  try {
    if (crossing.sink === 'net.read') {
      if (!crossing.hosts?.length || crossing.hosts.length > MAX_RULE_HOSTS || crossing.hasQuery)
        return null;
      scope = capabilityReadScope({
        hosts: crossing.hosts,
        methods: crossing.methods?.includes('POST') ? crossing.methods : ['GET', 'HEAD'],
        ...path,
        ...(crossing.tool ? { tools: [crossing.tool] } : {}),
      });
    } else if (crossing.sink === 'net.send') {
      if (!crossing.recipients?.length && !crossing.hosts?.length) return null;
      dataClass = 'private';
      scope = capabilitySendScope({
        ...(crossing.recipients?.length ? { recipients: crossing.recipients } : {}),
        ...(crossing.hosts?.length
          ? { hosts: crossing.hosts, methods: crossing.methods, ...path }
          : {}),
      });
    } else return null;
  } catch {
    return null;
  }
  const expiries = expiriesFor(crossing.sink, dataClass);
  return expiries
    ? {
        sink: crossing.sink,
        scope,
        dataClass,
        expiry: expiries.default,
        expiries: [...expiries.options],
      }
    : null;
}
export function egressOffer(host: unknown): CapabilityOffer | null {
  const name = typeof host === 'string' ? host.trim().toLowerCase() : '';
  return exactHttpsHost(name)
    ? capabilityOfferFor({ sink: 'net.read', hosts: [name] }, 'private')
    : null;
}
export function toolHosts(crossing: Crossing): string[] {
  if (crossing.hosts?.length) return crossing.hosts;
  try {
    return crossing.url ? [new URL(crossing.url).hostname] : [];
  } catch {
    return [];
  }
}
