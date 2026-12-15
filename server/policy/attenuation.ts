import { ALL_BOTS, joinLabels, normalizeLabel } from '../trust/index.ts';
import { toolEffect, ARGUMENT_EFFECT_TOOLS } from './policy.ts';
import type { LabelsInput, TrustLabel } from '../trust/index.ts';
import type { Policy } from './policy.ts';
import type { Effect } from './policy-records.ts';

export type ToolCeiling = 'allow' | 'ask' | 'per_call';
export type AuthorityLevel = 'read' | 'draft' | 'act';
type Vocabulary<Value> = Value[] & { includes(value: unknown): value is Value };
type PolicyRead = Pick<Policy, 'rules' | 'revision' | 'decide' | 'capabilitiesFor'>;
export type DelegatingTurn = {
  runId: string;
  rootRunId: string;
  account: string;
  botId?: string;
  principals: string[];
  tools: string[];
  grants?: string[];
  deadline?: number;
  labels?: unknown;
  authority?: unknown;
};
export type DelegationRequest =
  | { kind: 'teammate'; childBotId: string; expiresAt?: number }
  | { kind: 'helper'; childBotId?: undefined; exclude?: ReadonlySet<string>; expiresAt?: number };
export type ChildAuthority = {
  computedAt: number;
  fromRunId: string;
  rootRunId: string;
  requester: string;
  audience: string;
  kind: 'teammate' | 'helper';
  principals: string[];
  tools: Record<string, ToolCeiling>;
  authority: AuthorityLevel;
  grants: string[];
  labels: TrustLabel;
  computer: 'own' | null;
  expiresAt: number;
};
type AuthorityInput = {
  tools?: unknown;
  principals?: unknown;
  labels?: LabelsInput | null;
  expiresAt?: unknown;
  grants?: unknown;
};
export type StoredAuthority = Pick<
  ChildAuthority,
  'tools' | 'principals' | 'labels' | 'expiresAt' | 'grants'
> &
  Partial<ChildAuthority>;

export const ATTENUATION_REFUSAL = 'Not allowed: this task needs more than this conversation has.';
const CEILINGS = new Set(['allow', 'ask', 'per_call']);
const AUTHORITIES = ['read', 'draft', 'act'] as Vocabulary<AuthorityLevel>;

export class AttenuationError extends Error {
  declare code: string;
  constructor(message = ATTENUATION_REFUSAL) {
    super(message);
    this.name = 'AttenuationError';
    this.code = 'attenuation';
  }
}

export function onePolicyRead<Read extends Pick<Policy, 'rules' | 'revision'>>(policy: Read): Read {
  const rules = policy.rules(),
    revision = policy.revision,
    view: Read = Object.create(policy);
  Object.defineProperty(view, 'revision', { value: revision });
  view.rules = () => rules;
  return view;
}

export function attenuate(
  {
    policy,
    owns = () => true,
    now = Date.now(),
  }: { policy: PolicyRead; owns?: (account: string, botId: string) => boolean; now?: number },
  parent: DelegatingTurn,
  request: DelegationRequest,
): ChildAuthority {
  if (
    !Array.isArray(parent.tools) ||
    !Array.isArray(parent.principals) ||
    !parent.principals.length
  )
    throw new AttenuationError();
  const teammate = request.kind === 'teammate';
  const principals = teammate ? [...parent.principals, request.childBotId] : [...parent.principals];
  const view = onePolicyRead(policy);
  const tools: Record<string, ToolCeiling> = {};
  for (const name of parent.tools) {
    if (request.kind === 'helper' && request.exclude?.has(name)) continue;
    if (ARGUMENT_EFFECT_TOOLS.has(name)) {
      tools[name] = 'per_call';
      continue;
    }
    let effect: Effect;
    try {
      effect = toolEffect(name, {});
    } catch {
      continue;
    }
    const decided = view.decide(effect, principals).decision;
    if (decided !== 'deny') tools[name] = decided;
  }
  if (!Object.keys(tools).length) throw new AttenuationError();
  const parentAuthority = AUTHORITIES.includes(parent.authority) ? parent.authority : 'act';
  const grants = teammate
    ? owns(parent.account, request.childBotId)
      ? ownGrants(policy, parent.account, request.childBotId, now)
      : []
    : Array.isArray(parent.grants)
      ? [...parent.grants]
      : [];
  const deadline = Number.isFinite(parent.deadline) ? parent.deadline! : now;
  return {
    computedAt: now,
    fromRunId: parent.runId,
    rootRunId: parent.rootRunId,
    requester: parent.account,
    audience: parent.account,
    kind: request.kind,
    principals,
    tools,
    authority: parentAuthority,
    grants,
    labels: joinLabels(normalizeLabel(parent.labels)),
    computer: teammate ? 'own' : null,
    expiresAt: teammate
      ? deadline
      : Number.isFinite(request.expiresAt)
        ? request.expiresAt!
        : deadline,
  };
}

export function ownGrants(
  policy: Pick<Policy, 'capabilitiesFor'>,
  account: string,
  botId: string,
  now = Date.now(),
): string[] {
  return policy
    .capabilitiesFor(account, botId, now)
    .filter((cap) => cap.botId === botId || cap.botId === ALL_BOTS)
    .map((cap) => cap.id);
}

export function readAuthority(json: unknown): StoredAuthority | null {
  let value: AuthorityInput | null;
  try {
    value = typeof json === 'string' ? JSON.parse(json) : null;
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { tools, principals, labels, expiresAt, grants } = value;
  if (
    !tools ||
    typeof tools !== 'object' ||
    Array.isArray(tools) ||
    !Object.values(tools).every((v) => CEILINGS.has(v))
  )
    return null;
  if (
    !Array.isArray(principals) ||
    !principals.length ||
    !principals.every((id) => typeof id === 'string' && id)
  )
    return null;
  if (
    !labels ||
    typeof labels !== 'object' ||
    normalizeLabel(labels).integrity !== labels.integrity ||
    normalizeLabel(labels).confidentiality !== labels.confidentiality
  )
    return null;
  if (!Number.isFinite(expiresAt) || !Array.isArray(grants)) return null;
  return value as StoredAuthority;
}

export function authorityRefusal(
  authority: Pick<ChildAuthority, 'expiresAt' | 'tools'> | null | undefined,
  name: string,
  now = Date.now(),
): string | null {
  if (!authority)
    return 'Not allowed: Botroom cannot read the authority this task was given, so it refuses every action in it. Nothing was done. Say so in your reply.';
  if (now > authority.expiresAt)
    return 'Not allowed: the turn that asked for this task has ended, and its authority with it. Nothing was done.';
  if (!Object.hasOwn(authority.tools, name))
    return `Not allowed: ${name} is wider than the turn that asked for this task, which could not use it. Nothing was done. Say what you needed it for in your reply.`;
  return null;
}
