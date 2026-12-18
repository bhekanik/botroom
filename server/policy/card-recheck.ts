import { WORKSPACE_OWNER } from '../access/index.ts';
import { isPublicLookupTool } from '../tools/index.ts';
import { capabilityMatches } from '../trust/index.ts';
import type { Capability } from '../trust/index.ts';
import { ownMailCrossing } from './connection-writes.ts';
import { applyHomeOrPublicExemption, isHomeWebRead } from './home-read-exemption.ts';
import { settleCardNotNeeded } from './policy-card-states.ts';
import type { CardPayload, RequestTrust, StoredCard } from './policy-records.ts';
import type { Policy } from './policy.ts';
import { markedRequest } from './request-labels.ts';
import { toolSubject } from './tool-subject.ts';
import { TOOL_SINKS, isConnectionWrite, toolCrossing } from './tool-sinks.ts';

type Recheck = {
  createdBefore: number;
  trustOf: (rootRunId: string) => RequestTrust;
};

export const NO_LONGER_ASKED =
  'Botroom no longer asks for this call. Nothing has run yet. Make exactly the same call again, once.';

const fixedRead = (name: string): boolean => {
  const entry = Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name]! : null;
  return entry?.sink === 'net.read' && entry.via === undefined && Array.isArray(entry.hosts);
};

function noLongerAsked(policy: Policy, card: StoredCard, trustOf: Recheck['trustOf']): boolean {
  const payload = JSON.parse(card.payload) as CardPayload;
  const { tool: name, args, rootRunId, botId, principals } = payload;
  if (
    payload.kind !== 'tool' ||
    payload.grantOnly === true ||
    payload.page ||
    !name ||
    !args ||
    !botId ||
    !principals ||
    typeof rootRunId !== 'string' ||
    (!fixedRead(name) && name !== 'web_read')
  )
    return false;
  const account = payload.account ?? WORKSPACE_OWNER;
  const trust = trustOf(rootRunId);
  const crossing = toolCrossing(name, args, {
    marked: markedRequest(trust),
    ...policy.toolContext(account),
  });
  if (!crossing || (!fixedRead(name) && !isHomeWebRead(name, crossing))) return false;
  const bound = { ...crossing, workItem: rootRunId };
  const subject = toolSubject({ name, args, chatId: card.chatId, botId, account, trust }, bound);
  const decision = applyHomeOrPublicExemption(
    policy.decideCrossing(subject, bound, principals, null, null),
    name,
    bound,
    trust,
    isPublicLookupTool(name),
  );
  return decision.decision === 'allow' && !decision.capabilityId;
}

export function settleUnneededCards(policy: Policy, { createdBefore, trustOf }: Recheck): string[] {
  const open = policy.db
    .prepare(
      "SELECT * FROM policy_cards WHERE status='pending' AND created<? AND deadline>? AND revision=? ORDER BY created",
    )
    .all(createdBefore, Date.now(), policy.revision) as StoredCard[];
  const settled: string[] = [];
  for (const card of open) {
    if (!noLongerAsked(policy, card, trustOf)) continue;
    policy.db.exec('BEGIN IMMEDIATE');
    try {
      if (settleCardNotNeeded(policy.db, card.id, NO_LONGER_ASKED)) settled.push(card.id);
      policy.db.exec('COMMIT');
    } catch (error) {
      policy.db.exec('ROLLBACK');
      throw error;
    }
  }
  if (settled.length) policy.changed();
  return settled;
}

export function settleCoveredMail(
  policy: Policy,
  capability: Capability,
  except: string,
): string[] {
  const now = Date.now();
  const open = policy.db
    .prepare(
      "SELECT * FROM policy_cards WHERE status='pending' AND id<>? AND deadline>? AND revision=? AND json_extract(payload,'$.kind')='tool' AND json_extract(payload,'$.capabilityOffer') IS NOT NULL",
    )
    .all(except, now, policy.revision) as StoredCard[];
  const settled: string[] = [];
  for (const card of open) {
    const payload = JSON.parse(card.payload) as CardPayload;
    if (!payload.tool || !isConnectionWrite(payload.tool) || payload.account !== capability.account)
      continue;
    const mail = ownMailCrossing(policy, payload.tool, payload.args, capability.account);
    if (
      !mail ||
      !capabilityMatches(
        capability,
        {
          ...mail,
          account: payload.account,
          botId: payload.botId,
          lineage: payload.principals,
          now,
        },
        payload.labels,
      )
    )
      continue;
    if (settleCardNotNeeded(policy.db, card.id, NO_LONGER_ASKED)) settled.push(card.id);
  }
  return settled;
}
