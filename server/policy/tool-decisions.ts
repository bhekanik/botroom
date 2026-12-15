import { browseDestination } from '../../workers/protocol/computer-browse.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { isPublicLookupTool, publicBrief } from '../tools/index.ts';
import { applyHomeOrPublicExemption } from './home-read-exemption.ts';
import { normalizeLabel, dataClassCovers } from '../trust/index.ts';
import { UNATTENDED_CARD_WINDOW_MS } from '../store/index.ts';
import { toolCallKey } from './call-key.ts';
import { toolHosts, capabilityOfferFor } from './capability-offers.ts';
import { EGRESS_REFUSED_REASON } from './egress-grants.ts';
import type {
  CallArgs,
  ComputerReach,
  ToolCallRequest,
  PolicyCard,
  ToolHopRequest,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { markedRequest } from './request-labels.ts';
import { decideOutboundPhoneCall } from './outbound-phone-decision.ts';
import { toolSubject } from './tool-subject.ts';
import { isConnectionWrite, toolCallLabels, toolCrossing, toolCallCopy } from './tool-sinks.ts';
import type { Crossing } from './tool-sinks.ts';

export { decideCrossing, recordCrossing } from './tool-crossings.ts';

export const PAGE_CHANGED_REASON =
  'The page changed after Botroom checked it, so Botroom asks again.';
function unreachableSite(
  args: CallArgs | null | undefined,
  crossing: Crossing | null | undefined,
  reach: ComputerReach | null | undefined,
): string | null {
  const action = args?.action;
  if (
    !reach ||
    !Array.isArray(reach.hosts) ||
    action?.type !== 'browse' ||
    action.op !== 'open' ||
    typeof crossing?.url !== 'string'
  )
    return null;
  try {
    browseDestination(crossing.url, reach.hosts, { exact: true, defaultDeny: true });
    return null;
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'browse_origin_denied'
      ? (crossing.hosts?.[0] ?? null)
      : null;
  }
}
function typedRead(
  name: string,
  args: CallArgs | null | undefined,
  crossing: Crossing | null | undefined,
): boolean {
  if (crossing?.sink !== 'net.read' || crossing.opaque === true || typeof crossing.url !== 'string')
    return false;
  return (
    name === 'web_read' ||
    (name === 'cloud_action' && args?.action?.type === 'browse' && args.action.op === 'open')
  );
}

export function toolContext(policy: Policy, account: string) {
  return { homeHost: policy.homeHost?.(account) ?? null };
}

export function decideToolCall(
  policy: Policy,
  {
    name,
    args,
    chatId,
    botId,
    account = WORKSPACE_OWNER,
    principals,
    rootRunId,
    trust = {},
    requestKey,
    deadline,
    page = null,
    pageChanged = false,
    reach = null,
    publicAuthorizationId = null,
    publicBriefReview = null,
    review = null,
    grants = null,
    cardless = false,
    ownComputer = false,
  }: ToolCallRequest,
) {
  if (isConnectionWrite(name))
    return review
      ? policy.decideConnectionWrite({
          name,
          args,
          review,
          chatId,
          botId,
          account,
          principals,
          rootRunId,
          trust,
          requestKey,
          deadline,
        })
      : null;
  if (name === 'phone_call_outbound') {
    return decideOutboundPhoneCall(policy, {
      name,
      args,
      chatId,
      botId,
      account,
      principals,
      rootRunId,
      trust,
      requestKey,
      deadline,
    });
  }
  if (name === 'public_research') {
    const brief = publicBrief(args);
    const chat = policy.store.chat(chatId);
    const deny = (reason: string) => ({ decision: 'deny', reason, capabilityId: null });
    if (!rootRunId || chat.botId !== botId || !policy.owns?.(account, botId))
      return deny('Only the bot owner can approve a public research handoff.');
    if (trust.unattended || trust.initiative)
      return deny(
        'Nobody is here to approve a public research brief. To open a public page yourself, call cloud_acquire with profile "general" and browse there.',
      );
    const exact = toolCallKey(name, args);
    const previous = policy.db
      .prepare(`SELECT id FROM policy_cards WHERE chatId=? AND json_extract(payload,'$.tool')='public_research'
        AND json_extract(payload,'$.rootRunId')=? AND json_extract(payload,'$.exact')=? ORDER BY created LIMIT 1`)
      .get(chatId, rootRunId, exact) as { id: string } | undefined;
    if (previous) {
      const card = policy.card(previous.id)!;
      if (
        card.payload.account !== account ||
        card.payload.botId !== botId ||
        card.payload.args?.brief !== brief ||
        card.deadline <= Date.now() ||
        card.revision !== policy.revision
      )
        return deny('The public brief approval changed or expired.');
      if (card.status === 'approved') {
        const spent = policy.spendToolCard(chatId, rootRunId, exact);
        return spent
          ? { decision: 'allow', cardId: spent }
          : deny('The public brief approval was already used.');
      }
      return card.status === 'pending'
        ? { decision: 'ask', cardId: card.id, card }
        : deny('The public brief was declined, cancelled or already used.');
    }
    if (
      publicAuthorizationId &&
      policy.reviewedPublicBrief?.({
        id: publicAuthorizationId,
        chatId,
        rootRunId,
        botId,
        account,
        brief,
      })
    ) {
      return {
        decision: 'allow',
        publicResearchAuthorization: { kind: 'automatic', id: publicAuthorizationId },
      };
    }
    const crossing = {
      sink: 'net.send',
      dataClass: 'private',
      destination: 'public websites',
      grantable: false,
    };
    const payload = {
      kind: 'tool',
      tool: name,
      args: { brief },
      exact,
      rootRunId,
      account,
      botId,
      principals,
      crossing,
      review: {
        words: 'send this brief to public research',
        title: 'Send this brief to public websites',
        reason:
          publicBriefReview?.reason ||
          'All text in this brief can go to public websites. Run once approves this exact brief only.',
        destination: 'Public websites',
        flagged: [],
      },
      ...policy.cardLabels({
        botId,
        requester: account,
        labels: JSON.stringify({ integrity: 'untrusted', confidentiality: 'private' }),
        untrusted: 1,
      }),
    };
    const card = policy.request({ chatId, requestKey, payload, deadline });
    return { decision: 'ask', cardId: card.id, card, reason: payload.review.reason };
  }
  if (name === 'cloud_action' && reach?.publicProfile === true && reach.publicBrowsing !== true) {
    return {
      decision: 'deny',
      reason: 'The public computer boundary is unavailable. Nothing was sent to the computer.',
      capabilityId: null,
    };
  }
  const publicBrowsing = name === 'cloud_action' && reach?.publicBrowsing === true;
  let crossing = toolCrossing(name, args, {
    page,
    marked: markedRequest(trust),
    ...policy.toolContext(account),
  });
  if (!crossing) return null;
  if (name === 'cloud_action' && (reach?.publicProfile === true || publicBrowsing)) {
    const input = normalizeLabel(trust.labels);
    if (
      input.confidentiality !== 'public' &&
      !(
        args?.action?.type === 'screenshot' ||
        args?.action?.type === 'scroll' ||
        (args?.action?.type === 'browse' && args.action.op === 'read')
      )
    ) {
      return {
        decision: 'deny',
        reason:
          'This public computer cannot receive private or secret input. Use a controlled computer for that work.',
        capabilityId: null,
      };
    }
    if (args?.action?.type === 'browse' && args.action.op === 'open') {
      try {
        browseDestination(args.action.url);
      } catch (error) {
        return { decision: 'deny', reason: (error as { code: string }).code, capabilityId: null };
      }
    }
  }
  if (name === 'cloud_action' && reach?.publicWeb === true && crossing.sink !== 'credential.change')
    return { decision: 'allow', reason: 'Runs on this bot’s own computer.', capabilityId: null };
  if (publicBrowsing && args?.action?.type === 'browse' && args.action.op === 'back')
    crossing = { ...crossing, opaque: false };
  if (typeof rootRunId === 'string' && rootRunId) crossing = { ...crossing, workItem: rootRunId };
  const gift =
    typedRead(name, args, crossing) &&
    (name !== 'cloud_action' || reach) &&
    trust.initiative !== true
      ? policy.given.decide(rootRunId, crossing.url, trust.labels)
      : null;
  if (gift?.given) crossing = { ...crossing, given: true };
  const subject = toolSubject(
    { name, args, chatId, botId, account, grants, trust },
    crossing,
    publicBrowsing
      ? { ...normalizeLabel(trust.labels), sources: trust.labels?.sources ?? [] }
      : undefined,
  );
  if (
    reach?.contained === true &&
    args?.action?.type === 'shell' &&
    crossing.sink === 'net.read' &&
    crossing.opaque === true &&
    policy
      .egressCapabilitiesFor(account, botId)
      .every((row) => dataClassCovers(row, JSON.parse(subject.labels)))
  )
    crossing = { ...crossing, contained: true };
  let result = applyHomeOrPublicExemption(
    {
      ...policy.decideCrossing(subject, crossing, principals, null, null),
      hosts: toolHosts(crossing),
    },
    name,
    crossing,
    trust,
    isPublicLookupTool(name),
  );
  const exact = toolCallKey(name, args, page);
  let beyond =
    result.decision === 'deny' || publicBrowsing ? null : unreachableSite(args, crossing, reach);
  if (beyond && gift?.given) {
    const door = policy.openDoor({ args, crossing, reach, rootRunId });
    if (door)
      beyond = unreachableSite(args, crossing, { ...reach, hosts: [...reach!.hosts!, door] });
  }
  if (beyond) {
    try {
      policy.recordBlockedEgress({
        botId,
        chatId,
        jobId: typeof args?.jobId === 'string' ? args.jobId : null,
        host: beyond,
        reason: 'not_allowed',
      });
    } catch {}
    const refusal = (why: string) => ({
      ...result,
      decision: 'deny',
      destination: beyond,
      capabilityId: null,
      reason: `This bot’s computer can reach only sites the person has granted, and ${beyond} is not one. ${why} Do not try to reach it another way.`,
    });
    if (cardless)
      return {
        ...result,
        decision: 'ask',
        reason: EGRESS_REFUSED_REASON,
        destination: beyond,
        capabilityId: null,
      };
    const card = policy.egressGrantCard({
      chatId,
      botId,
      account,
      principals,
      rootRunId,
      host: beyond,
      step: args.action,
      jobId: args?.jobId,
      deadline,
    });
    return card
      ? {
          ...result,
          decision: 'ask',
          reason: EGRESS_REFUSED_REASON,
          destination: beyond,
          capabilityId: null,
          cardId: card.id,
          card,
        }
      : refusal('The person has not granted it.');
  }
  if (result.decision === 'allow') {
    const refused = result.capabilityId
      ? policy.recordCrossing(
          subject,
          { ...crossing, host: toolHosts(crossing)[0] ?? null },
          result,
        )
      : null;
    if (refused) return { ...result, decision: 'deny', reason: refused };
    policy.spendToolCard(chatId, rootRunId, exact);
    return result;
  }
  if (result.decision === 'deny') return result;
  if (cardless) return { ...result, decision: 'ask' };
  const spent = policy.spendToolCard(chatId, rootRunId, exact);
  if (spent)
    return {
      ...result,
      decision: 'allow',
      reason: 'You allowed this exact call once.',
      cardId: spent,
    };
  if (
    name === 'web_read' &&
    ownComputer === true &&
    result.step === 9 &&
    crossing.sink === 'net.read' &&
    normalizeLabel(trust.labels).confidentiality !== 'secret'
  )
    return { ...result, decision: 'deny', ownBrowser: true, capabilityId: null };
  const call = page === null ? null : toolCallKey(name, args);
  if (call && policy.voidStalePageCards(chatId, rootRunId, call, exact)) pageChanged = true;
  if (pageChanged) result = { ...result, reason: PAGE_CHANGED_REASON };
  const waiting = policy.db
    .prepare(`SELECT id FROM policy_cards WHERE chatId=? AND status='pending' AND deadline>? AND json_extract(payload,'$.kind')='tool'
      AND json_extract(payload,'$.exact')=? AND json_extract(payload,'$.rootRunId')=? ORDER BY created LIMIT 1`)
    .get(chatId, Date.now(), exact, rootRunId) as { id: string } | undefined;
  const offer =
    result.step === 9
      ? capabilityOfferFor({ ...crossing, hosts: toolHosts(crossing) }, result.dataClass)
      : null;
  const copy = toolCallCopy(name, args, crossing);
  const payload = {
    kind: 'tool',
    tool: name,
    args,
    exact,
    rootRunId,
    account,
    botId,
    principals,
    crossing,
    ...(page ? { page, call } : {}),
    review: {
      reason: result.reason,
      flagged: result.flagged,
      destination: result.destination,
      ...(copy ?? {}),
    },
    ...(offer ? { capabilityOffer: offer } : {}),
    ...policy.cardLabels(subject),
  };
  let card: PolicyCard;
  try {
    card = waiting
      ? policy.card(waiting.id)!
      : policy.request({
          chatId,
          requestKey,
          payload,
          deadline:
            trust.unattended === true
              ? Math.max(deadline, Date.now() + UNATTENDED_CARD_WINDOW_MS)
              : deadline,
        });
  } catch (error) {
    return policy.cardRefused(error);
  }
  return { ...result, decision: 'ask', cardId: card.id, card };
}

export function decideToolHop(
  policy: Policy,
  {
    name,
    args,
    chatId,
    botId,
    account = WORKSPACE_OWNER,
    principals,
    trust = {},
    rootRunId = null,
    grants = null,
    from = null,
  }: ToolHopRequest,
) {
  let crossing = toolCrossing(name, args, {
    marked: markedRequest(trust),
    ...policy.toolContext(account),
  });
  if (!crossing)
    return { decision: 'deny', reason: 'Botroom cannot tell where this redirect goes.' };
  if (typeof rootRunId === 'string' && rootRunId) crossing = { ...crossing, workItem: rootRunId };
  if (
    typedRead(name, args, crossing) &&
    trust.initiative !== true &&
    policy.given.decide(rootRunId, crossing.url, trust.labels, { redirect: true, from }).given
  )
    crossing = { ...crossing, given: true };
  const subject = {
    id: null,
    chatId,
    botId,
    requester: account,
    ...(Array.isArray(grants) ? { grants } : {}),
    labels: JSON.stringify(toolCallLabels(name, crossing, trust.labels, args)),
    untrusted: trust.untrusted === true ? 1 : 0,
    unattended: trust.unattended === true ? 1 : 0,
  };
  const result = applyHomeOrPublicExemption(
    {
      ...policy.decideCrossing(subject, crossing, principals, null, null),
      hosts: toolHosts(crossing),
    },
    name,
    crossing,
    trust,
    false,
  );
  if (result.decision !== 'allow' || !result.capabilityId) return result;
  const refused = policy.recordCrossing(
    subject,
    { ...crossing, host: toolHosts(crossing)[0] ?? null },
    result,
  );
  return refused ? { ...result, decision: 'deny', reason: refused } : result;
}
