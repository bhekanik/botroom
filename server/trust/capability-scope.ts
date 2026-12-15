import { nonEmptyString, isObject } from './trust-values.ts';

import type { Capability, CapabilityScope, TrustAction, Confidentiality } from './trust-types.ts';

import { CONFIDENTIALITY, normalizeLabel } from './trust-labels.ts';

export const ALL_BOTS = '*';

export const GRANTABLE_SINKS = Object.freeze(['net.read', 'net.send']);

export const GRANTABLE_CLASSES = Object.freeze(['public', 'private']);

export const SCOPE_KEYS = Object.freeze([
  'hosts',
  'methods',
  'recipients',
  'pathPrefix',
  'maxBytes',
  'allowQuery',
  'kinds',
  'tools',
  'workItem',
  'address',
]);

export function stringValues(...values: (string | string[] | null | undefined)[]): string[] | null {
  const result = values.flatMap((value) =>
    value === undefined || value === null ? [] : Array.isArray(value) ? value : [value],
  );
  return result.every(nonEmptyString) ? result : null;
}

export function readScope(capability: Capability): CapabilityScope | null {
  let scope: CapabilityScope;
  try {
    scope =
      typeof capability.scope === 'string'
        ? (JSON.parse(capability.scope) as CapabilityScope)
        : capability.scope;
  } catch {
    return null;
  }
  if (!isObject(scope) || Object.keys(scope).some((key) => !SCOPE_KEYS.includes(key))) return null;
  for (const key of ['hosts', 'methods', 'recipients', 'kinds', 'tools'] as const) {
    if (
      scope[key] !== undefined &&
      (!Array.isArray(scope[key]) || !scope[key].length || !scope[key].every(nonEmptyString))
    )
      return null;
  }
  if (scope.pathPrefix !== undefined && !nonEmptyString(scope.pathPrefix)) return null;
  if (scope.workItem !== undefined && !nonEmptyString(scope.workItem)) return null;
  if (scope.address !== undefined && !nonEmptyString(scope.address)) return null;
  if (scope.maxBytes !== undefined && (!Number.isSafeInteger(scope.maxBytes) || scope.maxBytes < 0))
    return null;
  if (scope.allowQuery !== undefined && typeof scope.allowQuery !== 'boolean') return null;
  return scope;
}

export function capabilityLifetime(
  capability: Capability,
  now = 0,
): 'invalid' | 'revoked' | 'expired' | 'live' {
  if (!isObject(capability) || !Number.isFinite(now)) return 'invalid';
  if (![capability.id, capability.account, capability.botId].every(nonEmptyString))
    return 'invalid';
  if (
    !GRANTABLE_SINKS.includes(capability.sink) ||
    !GRANTABLE_CLASSES.includes(capability.dataClass) ||
    !readScope(capability)
  )
    return 'invalid';
  if (capability.revokedAt !== undefined && capability.revokedAt !== null) return 'revoked';
  return capability.expiresAt === undefined ||
    capability.expiresAt === null ||
    (Number.isFinite(capability.expiresAt) && capability.expiresAt > now)
    ? 'live'
    : 'expired';
}

export function capabilityLive(capability: Capability, now = 0): boolean {
  return capabilityLifetime(capability, now) === 'live';
}

export function hostMatches(pattern: unknown, host: unknown): boolean {
  if (!nonEmptyString(pattern) || !nonEmptyString(host)) return false;
  const wanted = pattern.toLowerCase(),
    actual = host.toLowerCase();
  if (wanted === '*') return false;
  if (wanted.startsWith('*.'))
    return actual.length > wanted.length - 1 && actual.endsWith(wanted.slice(1));
  return actual === wanted;
}

export function normalizedPath(value: unknown): string | null {
  if (!nonEmptyString(value) || value.includes('\0')) return null;
  const absolute = value.startsWith('/');
  const parts: string[] = [];
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  return `${absolute ? '/' : ''}${parts.join('/')}` || (absolute ? '/' : '.');
}

export function pathInside(value: unknown, prefix: unknown): boolean {
  const path = normalizedPath(value),
    root = normalizedPath(prefix);
  if (!path || !root || path.startsWith('/') !== root.startsWith('/')) return false;
  return path === root || (root === '/' && path.startsWith('/')) || path.startsWith(`${root}/`);
}

export function actionUrl(action: TrustAction): URL | false | null {
  if (action.url === undefined) return null;
  if (!nonEmptyString(action.url)) return false;
  try {
    return new URL(action.url);
  } catch {
    return false;
  }
}

export function actionAccount(action: TrustAction, capability: Capability): boolean {
  if (action.account !== capability.account || action.sink !== capability.sink) return false;
  return (
    capability.botId === '*' ||
    action.botId === capability.botId ||
    (Array.isArray(action.lineage) && action.lineage.includes(capability.botId))
  );
}

export function dataClassCovers(
  capability: { dataClass: Confidentiality },
  labels: unknown,
): boolean {
  return (
    CONFIDENTIALITY.indexOf(capability.dataClass) >=
    CONFIDENTIALITY.indexOf(normalizeLabel(labels).confidentiality)
  );
}

export function methodsMatch(
  action: TrustAction,
  scope: CapabilityScope,
  fallback?: string,
): boolean {
  const methods = stringValues(
    action.methods,
    action.method ?? (action.methods === undefined ? fallback : undefined),
  );
  return (
    methods !== null &&
    methods.length > 0 &&
    methods.every((method) => scope.methods!.includes(method.toUpperCase()))
  );
}

export function toolCovered(scope: CapabilityScope, action: TrustAction): boolean {
  if (action.tool === undefined) return scope.tools === undefined;
  return (
    nonEmptyString(action.tool) && scope.tools !== undefined && scope.tools.includes(action.tool)
  );
}

export function capabilityMatches(
  capability: Capability,
  action: TrustAction,
  labels: unknown,
): boolean {
  if (
    !isObject(action) ||
    !capabilityLive(capability, action.now ?? 0) ||
    !actionAccount(action, capability) ||
    !dataClassCovers(capability, labels)
  )
    return false;
  const scope = readScope(capability)!,
    label = normalizeLabel(labels),
    url = actionUrl(action);
  if (url === false || !toolCovered(scope, action)) return false;
  if (scope.workItem !== undefined && action.workItem !== scope.workItem) return false;

  if (capability.sink === 'net.read') {
    if (!scope.hosts || !scope.methods) return false;
    const hosts = stringValues(
      action.hosts,
      action.host,
      url?.hostname,
      action.hosts === undefined && action.host === undefined && !url
        ? action.destination
        : undefined,
    );
    if (
      !hosts?.length ||
      !hosts.every((host) => scope.hosts!.some((pattern) => hostMatches(pattern, host))) ||
      !methodsMatch(action, scope, 'GET')
    )
      return false;
    const paths = Array.isArray(action.paths)
      ? action.paths
      : [action.path ?? url?.pathname ?? '/'];
    if (
      scope.pathPrefix !== undefined &&
      !(paths.length && paths.every((path) => pathInside(path, scope.pathPrefix)))
    )
      return false;
    if (scope.address !== undefined) return !!url && url.href.split('#')[0] === scope.address;
    const hasQuery =
      !!url?.search ||
      action.hasQuery === true ||
      (typeof action.query === 'string' && action.query.length > 0);
    return (
      scope.allowQuery === true ||
      (label.integrity !== 'untrusted' && label.confidentiality === 'public') ||
      !hasQuery
    );
  }

  if (capability.sink === 'net.send') {
    const recipients = stringValues(
      action.recipients,
      action.recipient,
      action.recipients === undefined && action.recipient === undefined && scope.recipients
        ? action.destination
        : undefined,
    );
    const hosts = stringValues(
      action.hosts,
      action.host,
      url?.hostname,
      action.hosts === undefined && action.host === undefined && !url && scope.hosts
        ? action.destination
        : undefined,
    );
    if (recipients === null || hosts === null || (!recipients.length && !hosts.length))
      return false;
    if (
      recipients.length &&
      (!scope.recipients || !recipients.every((recipient) => scope.recipients!.includes(recipient)))
    )
      return false;
    if (
      hosts.length &&
      (!scope.hosts ||
        !hosts.every((host) => scope.hosts!.some((pattern) => hostMatches(pattern, host))))
    )
      return false;
    if (scope.methods && !methodsMatch(action, scope)) return false;
    if (scope.pathPrefix !== undefined) {
      const paths = Array.isArray(action.paths)
        ? action.paths
        : action.path !== undefined || url
          ? [action.path ?? url!.pathname]
          : [];
      if (!paths.length || !paths.every((path) => pathInside(path, scope.pathPrefix))) return false;
    }
    return (
      scope.maxBytes === undefined ||
      (Number.isSafeInteger(action.bytes) && action.bytes! >= 0 && action.bytes! <= scope.maxBytes)
    );
  }
  return false;
}

export function capabilityLost(capability: Capability, now = 0): string | null {
  if (isObject(capability) && capability.revokedAt !== undefined && capability.revokedAt !== null)
    return 'The grant for this was revoked.';
  return capabilityLifetime(capability, now) === 'live' ? null : 'The grant for this has expired.';
}
