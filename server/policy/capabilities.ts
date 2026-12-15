import { randomUUID } from 'node:crypto';
import { shellCrossing, reviewJobSecrets } from '../computers/index.ts';
import { WORKSPACE_OWNER, required } from '../access/index.ts';
import type { ChatRow } from '../store/index.ts';
import { ALL_BOTS, CONFIDENTIALITY } from '../trust/index.ts';
import { toolCallKey } from './call-key.ts';
import { settleCoveredMail } from './card-recheck.ts';
import { ownMailCrossing } from './connection-writes.ts';
import {
  decodeCapability,
  capabilityAccount,
  capabilityScope,
  egressOffer,
  capabilityOfferFor,
  toolHosts,
} from './capability-offers.ts';
import { jobEffect } from './effects.ts';
import { DAY_MS } from './grant-expiry.ts';
import { reviewRefusal, moveCards } from './policy-card-states.ts';
import type {
  CapabilityRow,
  StoredCapability,
  CapabilityGrant,
  CapabilityUse,
  PolicyCard,
  CapabilityOffer,
  ToolCardPayload,
  CardPayload,
  StoredJob,
  JobInput,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { markedRequest } from './request-labels.ts';
import { isConnectionWrite, toolCrossing, toolCallLabels } from './tool-sinks.ts';

export function capability(policy: Policy, id: unknown): CapabilityRow | null {
  return typeof id === 'string'
    ? (decodeCapability(
        policy.db.prepare('SELECT * FROM capabilities WHERE id=?').get(id) as
          | StoredCapability
          | undefined,
      ) ?? null)
    : null;
}

export function capabilitiesFor(
  policy: Policy,
  account: string,
  botId: string | null = null,
  now = Date.now(),
): CapabilityRow[] {
  account = capabilityAccount(account);
  if ((botId !== null && typeof botId !== 'string') || !Number.isFinite(now))
    throw new Error('Invalid capability lookup.');
  const rows = policy.db
    .prepare(
      `SELECT * FROM capabilities WHERE account=? AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?) ${botId === null ? '' : 'AND (botId=? OR botId=?)'} ORDER BY createdAt,id`,
    )
    .all(
      ...(botId === null ? [account, now] : [account, now, botId, ALL_BOTS]),
    ) as StoredCapability[];
  return rows.map(decodeCapability) as CapabilityRow[];
}

export function grantCapability(
  policy: Policy,
  {
    account,
    botId,
    sink,
    scope,
    dataClass,
    expiresAt,
    createdBy,
    cardId,
    fingerprint,
  }: CapabilityGrant,
): CapabilityRow {
  account = capabilityAccount(account);
  if (botId === ALL_BOTS) {
  } else {
    botId = policy.store.bot(botId).id;
    if (policy.owns && !policy.owns(account, botId))
      throw new Error('Only this bot’s owner can grant a capability.');
  }
  if (!['net.read', 'net.send'].includes(sink))
    throw new Error('Choose a net.read or net.send capability.');
  if (!CONFIDENTIALITY.includes(dataClass) || dataClass === 'secret')
    throw new Error('Choose public or private data for this capability.');
  scope = capabilityScope(sink, scope);
  const now = Date.now();
  if (expiresAt !== null) {
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now)
      throw new Error('Capability expiry must be in the future.');
    if (expiresAt > now + 90 * DAY_MS + 60_000)
      throw new Error('A finite capability expiry can last at most 90 days.');
  }
  if (createdBy !== account) throw new Error('Only the owning account can grant this capability.');
  if (cardId !== undefined || fingerprint !== undefined) {
    const card = policy.card(cardId as string);
    const job =
      card?.payload.kind === 'job'
        ? (policy.db
            .prepare('SELECT requester,botId FROM execution_jobs WHERE id=?')
            .get(card.payload.jobId!) as { requester: string | null; botId: string } | undefined)
        : card?.payload.kind === 'tool'
          ? { requester: card.payload.account, botId: card.payload.botId }
          : null;
    const offer =
      card?.payload.capabilityOffer ??
      (card?.payload.hostOffer
        ? {
            sink: 'net.read',
            scope: { hosts: card.payload.hostOffer.hosts, methods: ['GET', 'HEAD'] },
            dataClass: 'private',
          }
        : null);
    if (
      reviewRefusal(card, { fingerprint, now }) ||
      !offer ||
      !job ||
      (job.requester ?? WORKSPACE_OWNER) !== account ||
      (botId !== ALL_BOTS && job.botId !== botId)
    )
      throw new Error('Capability grant review is stale or not owned by this account.');
    const offered = capabilityScope(offer.sink, offer.scope);
    if (
      sink !== offer.sink ||
      dataClass !== offer.dataClass ||
      JSON.stringify(scope) !== JSON.stringify(offered)
    )
      throw new Error('Capability differs from the reviewed action.');
  }
  const encoded = JSON.stringify(scope);
  const existing = policy
    .capabilitiesFor(account, botId, now)
    .find(
      (row) =>
        row.sink === sink && row.dataClass === dataClass && JSON.stringify(row.scope) === encoded,
    );
  if (existing) return existing;
  const id = `cap_${randomUUID()}`;
  const { capability, settled } = policy.store.tx(() => {
    policy.db
      .prepare(`INSERT INTO capabilities(id,account,botId,sink,scope,dataClass,createdAt,expiresAt,revokedAt,createdBy,lastUsedAt)
      VALUES (?,?,?,?,?,?,?,?,NULL,?,NULL)`)
      .run(id, account, botId, sink, encoded, dataClass, now, expiresAt, createdBy);
    const capability = decodeCapability(
      policy.db.prepare('SELECT * FROM capabilities WHERE id=?').get(id) as StoredCapability,
    )!;
    return { capability, settled: settleCoveredMail(policy, capability, cardId ?? '') };
  });
  if (settled.length) policy.changed();
  return capability;
}

export function revokeCapability(
  policy: Policy,
  { id, account }: { id: string; account: string },
): CapabilityRow[] {
  account = capabilityAccount(account);
  id = required(id, 'Capability ID', 200);
  const row = policy.db
    .prepare('SELECT id FROM capabilities WHERE id=? AND account=?')
    .get(id, account);
  if (!row) throw new Error('Capability not found.');
  policy.store.tx(() => {
    policy.db
      .prepare('INSERT INTO policy_audit(revision,event,payload,created) VALUES (?,?,?,?)')
      .run(policy.revision, 'capability_revoked', JSON.stringify({ id, account }), Date.now());
    policy.db
      .prepare('UPDATE capabilities SET revokedAt=COALESCE(revokedAt,?) WHERE id=? AND account=?')
      .run(Date.now(), id, account);
    const granted =
      "SELECT cardId FROM policy_outcomes WHERE json_extract(result,'$.capabilityId')=?";
    policy.db
      .prepare(`UPDATE execution_jobs SET capabilityId=? WHERE capabilityId IS NULL AND status NOT IN ('completed','failed','cancelled','needs_review')
        AND (id IN (SELECT jobId FROM capability_usage WHERE capabilityId=?) OR id IN (SELECT json_extract(payload,'$.jobId') FROM policy_cards WHERE id IN (${granted})))`)
      .run(id, id, id);
    moveCards(policy.db, 'invalidate', { where: `id IN (${granted})`, args: [id] });
  });
  policy.changed();
  return policy.capabilitiesFor(account);
}

export function recordCapabilityUse(
  policy: Policy,
  { capability, job, action, decision = 'allowed' }: CapabilityUse,
) {
  if (!capability?.id || (!job?.id && !job?.botId))
    throw new Error('Capability use needs its capability and its job or bot.');
  const host = action.host ?? action.hosts?.[0] ?? action.recipients?.[0] ?? null;
  const method = action.method ?? action.methods?.[0] ?? null;
  const bytes = Number.isSafeInteger(action.bytes) && action.bytes! >= 0 ? action.bytes! : null;
  const now = Date.now();
  return policy.store.tx(() => {
    const existing = job.id
      ? (policy.db
          .prepare(
            'SELECT id FROM capability_usage WHERE capabilityId=? AND jobId=? AND decision=?',
          )
          .get(capability.id, job.id, decision) as { id: number } | undefined)
      : null;
    if (existing) return existing;
    const usage = policy.db
      .prepare(
        'INSERT INTO capability_usage(capabilityId,jobId,host,method,bytes,decision,createdAt) VALUES (?,?,?,?,?,?,?)',
      )
      .run(capability.id, job.id ?? null, host, method, bytes, decision, now);
    policy.db
      .prepare(`INSERT INTO egress_audit(createdAt,jobId,workerId,botId,chatId,host,method,bytes,decision,capabilityId,reason)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        now,
        job.id ?? null,
        job.workerId ?? job.input?.workerId ?? null,
        job.botId,
        job.chatId as string | null,
        host,
        method,
        bytes,
        decision,
        capability.id,
        String(action.reason ?? '').slice(0, 600),
      );
    policy.db.prepare('UPDATE capabilities SET lastUsedAt=? WHERE id=?').run(now, capability.id);
    if (job.id)
      policy.db
        .prepare('UPDATE execution_jobs SET capabilityId=? WHERE id=?')
        .run(capability.id, job.id);
    return { id: Number(usage.lastInsertRowid), createdAt: now };
  });
}

export function liveToolOffer(policy: Policy, card: PolicyCard, account: string): CapabilityOffer {
  const payload = card.payload as ToolCardPayload,
    offer = payload.capabilityOffer as CapabilityOffer;
  let chat: ChatRow | null = null;
  try {
    chat = policy.store.chat(card.chatId);
  } catch {
    chat = null;
  }
  if (
    !['net.read', 'net.send'].includes(offer?.sink) ||
    payload.account !== account ||
    !policy.owns?.(account, payload.botId) ||
    chat?.botId !== payload.botId
  )
    throw new Error('This account cannot save this capability.');
  const page = payload.page ?? null;
  if (payload.grantOnly === true) {
    const expected = egressOffer(payload.egressHost);
    if (
      !expected ||
      JSON.stringify(expected) !==
        JSON.stringify({ ...offer, scope: capabilityScope(offer.sink, offer.scope) })
    )
      throw new Error('This grant is no longer offered.');
    return expected;
  }
  const trust = {
    labels: policy.store.requestLabels(payload.rootRunId),
    untrusted: policy.store.readUntrusted(payload.rootRunId),
  };
  const write = isConnectionWrite(payload.tool);
  const crossing = write
    ? ownMailCrossing(policy, payload.tool, payload.args, account)
    : toolCrossing(payload.tool, payload.args, {
        page,
        marked: markedRequest(trust),
        ...policy.toolContext(account),
      });
  if (write && !crossing) throw new Error('This grant is no longer offered.');
  if (!crossing || toolCallKey(payload.tool, payload.args, page) !== payload.exact)
    throw new Error('This review’s call changed.');
  const subject = {
    botId: payload.botId,
    requester: account,
    labels: JSON.stringify(toolCallLabels(payload.tool, crossing, trust.labels, payload.args)),
    untrusted: trust.untrusted ? 1 : 0,
    unattended: 0,
  };
  const result = policy.decideCrossing(subject, crossing, payload.principals, null, null);
  const expected =
    result.step === 9
      ? capabilityOfferFor({ ...crossing, hosts: toolHosts(crossing) }, result.dataClass)
      : null;
  if (
    !expected ||
    JSON.stringify(expected) !==
      JSON.stringify({ ...offer, scope: capabilityScope(offer.sink, offer.scope) })
  )
    throw new Error('This grant is no longer offered.');
  return expected;
}

export function liveOffer(policy: Policy, payload: CardPayload, account: string): CapabilityOffer {
  const offer = payload.capabilityOffer as CapabilityOffer;
  const job =
    payload.kind === 'job' &&
    (policy.db.prepare('SELECT * FROM execution_jobs WHERE id=?').get(payload.jobId!) as
      | StoredJob
      | undefined);
  if (
    !job ||
    !['net.read', 'net.send'].includes(offer?.sink) ||
    job.botId !== policy.store.chat(job.chatId).botId ||
    (job.requester ?? WORKSPACE_OWNER) !== account ||
    !policy.owns?.(account, job.botId) ||
    policy.computers?.account(payload.computer?.id) !== account
  )
    throw new Error('This account cannot save this capability.');
  const input = JSON.parse(job.input) as JobInput;
  if (
    input.kind !== 'shell' ||
    JSON.stringify(input) !== JSON.stringify(payload.input) ||
    job.deadline <= Date.now() ||
    !['waiting_approval', 'queued'].includes(job.status)
  )
    throw new Error('This review’s job changed or expired.');
  const principals: string[] = [
    ...new Set([
      ...policy.store.chat(job.chatId).lineage,
      job.botId,
      ...JSON.parse(job.principals),
    ]),
  ];
  const level = policy.computers?.level(input.workerId) ?? 'off',
    crossing = shellCrossing(input.command, input.cwd ?? null);
  const trust = policy.decideCrossing(
    job,
    crossing,
    principals,
    level,
    policy.decideComputerRun(jobEffect(input), principals, level, { botId: job.botId }),
  );
  const expected = trust.step === 9 ? capabilityOfferFor(crossing, trust.dataClass) : null;
  if (
    !expected ||
    JSON.stringify(expected) !==
      JSON.stringify({ ...offer, scope: capabilityScope(offer.sink, offer.scope) })
  )
    throw new Error('This grant is no longer offered.');
  if (
    policy.secrets &&
    reviewJobSecrets(policy.secrets, input.command as string, { account, botId: job.botId })
      .decision !== 'allow'
  )
    throw new Error('Secret use still requires exact review.');
  return expected;
}
