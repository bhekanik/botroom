import type {
  SinkRule,
  TrustAction,
  LabelsInput,
  TrustPreview,
  TrustRule,
  Capability,
  TrustEnvironment,
  TrustDecision,
} from './trust-types.ts';

import {
  actionUrl,
  stringValues,
  hostMatches,
  pathInside,
  capabilityLost,
  dataClassCovers,
  capabilityMatches,
} from './capability-scope.ts';

import { normalizeLabel } from './trust-labels.ts';

import { nonEmptyString, isObject } from './trust-values.ts';

export type { Integrity } from './trust-types.ts';

export type { Confidentiality } from './trust-types.ts';

export type { TrustLabel } from './trust-types.ts';

export type { LabelSource } from './trust-types.ts';

export type { RunLabels } from './trust-types.ts';

export type { LabelsInput } from './trust-types.ts';

export type { SinkRule } from './trust-types.ts';

export type { CapabilityScope } from './trust-types.ts';

export type { Capability } from './trust-types.ts';

export type { TrustReview } from './trust-types.ts';

export type { TrustAction } from './trust-types.ts';

export type { TrustRule } from './trust-types.ts';

export type { TrustEnvironment } from './trust-types.ts';

export type { TrustPreview } from './trust-types.ts';

export type { TrustDecision } from './trust-types.ts';

export { ALL_BOTS } from './capability-scope.ts';

export { CONFIDENTIALITY } from './trust-labels.ts';

export { CLEAN_LABEL } from './trust-labels.ts';

export { normalizeLabel } from './trust-labels.ts';

export { joinLabels } from './trust-labels.ts';

export { accumulateLabels } from './trust-labels.ts';

export { capabilityLifetime } from './capability-scope.ts';

export { capabilityLive } from './capability-scope.ts';

export { dataClassCovers } from './capability-scope.ts';

export { capabilityMatches } from './capability-scope.ts';

export { capabilityLost } from './capability-scope.ts';

export const SINKS: Readonly<Record<string, Readonly<SinkRule>>> = Object.freeze({
  local_read: Object.freeze({ default: 'allow', effect: 'Read local content' }),
  'net.read': Object.freeze({ default: 'allow', effect: 'Read from an external destination' }),
  'net.send': Object.freeze({ default: 'ask', effect: 'Send data to an external destination' }),
  'file.write': Object.freeze({ default: 'ask', effect: 'Write a local file' }),
  'state.change': Object.freeze({ default: 'ask', effect: 'Change persistent state' }),
  'render.external': Object.freeze({ default: 'ask', effect: 'Load external content' }),
  'credential.change': Object.freeze({
    default: 'ask',
    effect: 'Change the sign-in of a connected account',
  }),
  'model.call': Object.freeze({ default: 'allow', effect: 'Call the model provider' }),
});

export const CREDENTIAL_CHANGE_REASON =
  'This changes the sign-in of a connected account, which only you do. It asks every time, and no rule or grant covers it.';

export const UNSHOWN_SEND_REASON =
  'This sends a stored draft by its ID, so the approval card cannot show the message. Nothing was sent. Send it with a connected app, or put the message in your reply for the person to read.';
export const CREDENTIAL_CHANGE_UNATTENDED_REASON =
  'This changes the sign-in of a connected account, which only you do, and nobody is here to ask. Use Connect in Settings.';

export const UNATTENDED_REASON =
  'This scheduled run read outside content, so it cannot open a new destination on its own. Approve the destination in the chat and ask again.';

const NETWORK_SINKS = new Set(['net.read', 'net.send', 'render.external']);

function destinationFor(action: TrustAction): string | string[] | null {
  if (action.destination !== undefined) return action.destination;
  const url = actionUrl(action);
  const values = stringValues(
    action.recipients,
    action.recipient,
    action.hosts,
    action.host,
    url === false ? undefined : url?.hostname,
    action.path,
    action.kind,
  );
  if (!values?.length) return null;
  return values.length === 1 ? values[0]! : values;
}

function previewFor(
  action: TrustAction = {},
  labels: LabelsInput | null | undefined,
): TrustPreview {
  const label = normalizeLabel(labels),
    sink = nonEmptyString(action.sink) ? action.sink : 'unknown';
  const sources = Array.isArray(action.sources)
    ? action.sources
    : Array.isArray(labels?.sources)
      ? labels.sources
      : [];
  const opaque = action.opaque === true;
  return {
    sink,
    destination: destinationFor(action),
    dataClass: label.confidentiality,
    sources: sources.filter(nonEmptyString),
    fields: opaque
      ? null
      : Array.isArray(action.fields)
        ? action.fields.filter(nonEmptyString)
        : [],
    bytes: Number.isSafeInteger(action.bytes) && action.bytes! >= 0 ? action.bytes! : null,
    effect: nonEmptyString(action.effect)
      ? action.effect
      : (SINKS[sink]?.effect ?? 'Review this action'),
    ...(opaque ? { unknown: true } : {}),
  };
}

function ruleMatches(row: TrustRule | null | undefined, action: TrustAction): boolean {
  const rule = row?.rule ?? row;
  if (!isObject(rule)) return false;
  if (
    rule.botId &&
    rule.botId !== action.botId &&
    !(Array.isArray(action.lineage) && action.lineage.includes(rule.botId))
  )
    return false;
  if (rule.account && rule.account !== action.account) return false;
  if (rule.sink && rule.sink !== action.sink) return false;
  if (rule.action && rule.action !== action.action) return false;
  if (rule.resource && rule.resource !== action.resource) return false;
  if (rule.kind && rule.kind !== action.kind) return false;
  if (rule.command) {
    if (!nonEmptyString(action.command)) return false;
    const command = action.command.trim().replace(/\s+/g, ' '),
      wanted = rule.command.trim().replace(/\s+/g, ' ');
    if (rule.exact ? command !== wanted : command !== wanted && !command.startsWith(`${wanted} `))
      return false;
  }
  if (rule.program) {
    const program =
      action.program ??
      (nonEmptyString(action.command) ? action.command.trim().split(/\s+/)[0] : null);
    if (program !== rule.program) return false;
  }
  if (rule.hosts) {
    const hosts = stringValues(action.hosts, action.host, action.destination);
    if (
      !hosts?.length ||
      !hosts.every((host) => rule.hosts!.some((pattern) => hostMatches(pattern, host)))
    )
      return false;
  }
  if (rule.methods) {
    const methods = stringValues(action.methods, action.method);
    if (
      !methods?.length ||
      !methods.every((method) => rule.methods!.includes(method.toUpperCase()))
    )
      return false;
  }
  if (
    (rule.pathPrefix || rule.hostPath) &&
    !pathInside(action.path, rule.pathPrefix ?? rule.hostPath)
  )
    return false;
  return true;
}

export function decideTrust({
  action = {},
  labels,
  capabilities = [],
  rules = [],
  environment = {},
}: {
  action?: TrustAction;
  labels?: LabelsInput | null;
  capabilities?: Capability[];
  rules?: TrustRule[];
  environment?: TrustEnvironment;
} = {}): TrustDecision {
  if (!isObject(action)) action = {};
  if (!isObject(environment)) environment = {};
  const label = normalizeLabel(labels),
    sink = nonEmptyString(action.sink) ? action.sink : 'unknown';
  const destination = destinationFor(action),
    preview = previewFor(action, labels);
  const context = {
    ...action,
    account: action.account ?? environment.account,
    botId: action.botId ?? environment.botId,
    lineage: action.lineage ?? environment.lineage,
    now: environment.now ?? action.now ?? 0,
  };
  const capabilityRows = Array.isArray(capabilities) ? capabilities : [];
  const ruleRows = Array.isArray(rules) ? rules : [];
  const effect = isObject(environment.effect) ? environment.effect : null;
  const marked = label.integrity === 'untrusted',
    opaque = action.opaque === true;
  const network = sink === 'net.read' || sink === 'net.send';
  const result = (
    step: number,
    decision: TrustDecision['decision'],
    reason: string,
    extra: Partial<TrustDecision> = {},
  ): TrustDecision => ({
    decision,
    reason,
    flagged: [],
    sink,
    destination,
    dataClass: label.confidentiality,
    preview,
    capabilityId: null,
    ruleId: null,
    step,
    ...extra,
  });
  const ruleId = (row: TrustRule | null | undefined): string | null =>
    nonEmptyString(row?.id) ? row.id : null;

  if (environment.level === 'off')
    return result(1, 'deny', 'General execution is off for this computer.');
  if (action.unshown === true) return result(1, 'deny', UNSHOWN_SEND_REASON);
  if (effect?.decision === 'deny')
    return result(
      effect.ruleId ? 2 : 1,
      'deny',
      nonEmptyString(effect.reason) ? effect.reason : 'A Deny rule matches this action.',
      { ruleId: effect.ruleId ?? null },
    );
  const deny = ruleRows.find(
    (row) => (row?.rule ?? row)?.decision === 'deny' && ruleMatches(row, context),
  );
  if (deny) return result(2, 'deny', 'A Deny rule matches this action.', { ruleId: ruleId(deny) });
  if (NETWORK_SINKS.has(sink) && environment.proxyAvailable === false)
    return result(2, 'deny', 'The egress proxy is unavailable.');
  if (nonEmptyString(action.capabilityId)) {
    const selected = capabilityRows.find((capability) => capability?.id === action.capabilityId);
    const lost = selected
      ? capabilityLost(selected, context.now)
      : 'The grant for this was revoked.';
    if (lost) return result(2, 'deny', lost, { capabilityId: action.capabilityId });
    if (!dataClassCovers(selected!, label))
      return result(2, 'deny', 'The selected capability does not cover this data class.', {
        capabilityId: selected!.id,
      });
  }

  if (sink === 'credential.change') {
    return environment.unattended === true
      ? result(2, 'deny', CREDENTIAL_CHANGE_UNATTENDED_REASON)
      : result(3, 'ask', CREDENTIAL_CHANGE_REASON);
  }

  const ask = ruleRows.find(
    (row) => (row?.rule ?? row)?.decision === 'ask' && ruleMatches(row, context),
  );
  if (ask)
    return result(3, 'ask', 'Your “Always ask” rule matches this action.', { ruleId: ruleId(ask) });
  if (environment.level === 'ask' || environment.askEveryTime === true)
    return result(3, 'ask', 'This computer is set to ask every time.');
  if (effect?.decision === 'ask' && effect.ruleId) {
    return result(
      3,
      'ask',
      nonEmptyString(effect.reason) ? effect.reason : 'Your “Always ask” rule matches this action.',
      { ruleId: effect.ruleId, flagged: strings(effect.flagged) },
    );
  }

  const capability =
    opaque || action.grantable === false
      ? null
      : capabilityRows.find((candidate) => capabilityMatches(candidate, context, label));
  if (capability)
    return result(4, 'allow', 'A live capability covers this action.', {
      capabilityId: capability.id,
    });
  if (
    sink === 'net.read' &&
    !opaque &&
    action.given === true &&
    label.confidentiality !== 'secret'
  ) {
    return result(4, 'allow', 'This address was given to the bot, not written by it.');
  }
  if (
    sink === 'net.read' &&
    !opaque &&
    (label.confidentiality === 'public' || (!marked && label.confidentiality !== 'secret'))
  ) {
    return result(5, 'allow', 'This is a typed read of public or trusted data.');
  }
  if (
    sink === 'net.read' &&
    !opaque &&
    action.ownAccount === true &&
    label.confidentiality !== 'secret'
  ) {
    return result(5, 'allow', 'This is a typed read of an account you connected.');
  }
  if (
    sink === 'net.send' &&
    !opaque &&
    action.ownAccount === true &&
    label.confidentiality !== 'secret'
  ) {
    return result(5, 'allow', 'This sends only to your own email address.');
  }
  if (sink === 'local_read' && action.proven === true)
    return result(6, 'allow', 'Local read allowed; mark the run with the source labels.');
  const unattendedMarked =
    environment.unattended === true && marked && (network || !Object.hasOwn(SINKS, sink));
  if (
    unattendedMarked &&
    (environment.queueUnattended !== true || label.confidentiality === 'secret')
  )
    return result(8, 'deny', UNATTENDED_REASON);
  if (
    !unattendedMarked &&
    action.contained === true &&
    sink === 'net.read' &&
    opaque &&
    label.confidentiality !== 'secret'
  ) {
    return result(9, 'allow', 'This bot’s computer reaches only the sites you granted.');
  }
  if (!Object.hasOwn(SINKS, sink))
    return result(7, 'ask', 'This action has an unknown sink and needs review.');

  const review = effect ?? environment.review ?? action.review;
  const flagged = strings(review?.flagged ?? action.flagged);
  if (sink === 'net.send')
    return result(9, 'ask', 'Sending data requires a matching capability or your approval.', {
      flagged,
    });
  if (sink === 'net.read' && (!opaque || marked || label.confidentiality === 'secret')) {
    const why =
      isObject(labels) && labels.unknown === true
        ? 'Botroom has no record of what this request read, so it asks before anything reaches the network.'
        : marked
          ? 'This reply read outside content earlier, so Botroom asks before anything reaches the network.'
          : 'This network read carries private data and needs review.';
    return result(9, 'ask', why, { flagged });
  }

  if (review?.decision === 'ask' || (environment.autoReview !== false && flagged.length)) {
    return result(
      10,
      'ask',
      nonEmptyString(review?.reason)
        ? review.reason
        : `Auto-review flagged this action${flagged.length ? `: ${flagged.join('; ')}` : ''}.`,
      { flagged },
    );
  }
  if (SINKS[sink]!.default === 'ask')
    return result(
      11,
      'ask',
      `${SINKS[sink]!.effect} requires a matching capability or your approval.`,
    );
  return result(
    11,
    'allow',
    nonEmptyString(review?.reason) && review.decision === 'allow'
      ? review.reason
      : 'No trust boundary crossing requires review.',
    { ruleId: review?.ruleId ?? null },
  );
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(nonEmptyString) : [];
}
