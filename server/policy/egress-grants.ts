import { WORKSPACE_OWNER } from '../access/index.ts';
import { egressOffer, capabilityAccount } from './capability-offers.ts';
import { CARD_LIMITS } from './card-limits.ts';
import type { CodedError } from './card-limits.ts';
import type {
  CallArgs,
  ComputerReach,
  PolicyCard,
  StoredCard,
  EgressGrantRequest,
  CapabilityRow,
  BlockedEgress,
  TunnelRecord,
  EgressAuditRow,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import type { Crossing } from './tool-sinks.ts';

export const EGRESS_REFUSED_REASON =
  'This bot’s computer can reach only sites you have granted, so it could not reach this one. A grant lets it reach this site until the grant ends.';

export function openDoor(
  policy: Policy,
  {
    args,
    crossing,
    reach,
    rootRunId,
  }: {
    args: CallArgs | null | undefined;
    crossing: Crossing | null | undefined;
    reach: ComputerReach | null | undefined;
    rootRunId: unknown;
  },
): string | null {
  const action = args?.action;
  if (
    action?.type !== 'browse' ||
    action.op !== 'open' ||
    reach?.door?.enabled !== true ||
    typeof crossing?.url !== 'string'
  )
    return null;
  let host: string;
  try {
    host = new URL(crossing.url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!reach.door.hosts.includes(host)) {
    if (reach.door.room < 1) return null;
    policy.given.noteDoor(rootRunId, reach.door.leaseId, host);
  }
  return host;
}

export function egressGrantCard(
  policy: Policy,
  {
    chatId,
    botId,
    account = WORKSPACE_OWNER,
    principals,
    rootRunId,
    host,
    step = null,
    jobId = null,
    deadline,
  }: EgressGrantRequest,
): PolicyCard | null {
  if (policy.owns && !policy.owns(account, botId)) return null;
  const offer = egressOffer(host);
  if (!offer) return null;
  policy.expireCards();
  const prior = policy.db
    .prepare(`SELECT id,status FROM policy_cards WHERE chatId=? AND json_extract(payload,'$.kind')='tool' AND json_extract(payload,'$.egressHost')=?
      AND (status='pending' OR status='denied' AND json_extract(payload,'$.rootRunId')=?) ORDER BY status='pending' DESC, created DESC LIMIT 1`)
    .get(chatId, offer.scope.hosts![0]!, rootRunId) as
    | Pick<StoredCard, 'id' | 'status'>
    | undefined;
  if (prior) return prior.status === 'pending' ? policy.card(prior.id) : null;
  const subject = {
    botId,
    requester: account,
    labels: JSON.stringify(policy.store.requestLabels(rootRunId) ?? null),
    untrusted: policy.store.readUntrusted(rootRunId) ? 1 : 0,
    unattended: 0,
  };
  const target = offer.scope.hosts![0]!;
  const payload = {
    kind: 'tool',
    grantOnly: true,
    egressHost: target,
    tool: 'cloud_action',
    args: step ? { action: step } : {},
    ...(typeof jobId === 'string' && jobId ? { cloudJobId: jobId } : {}),
    exact: `egress:${target}`,
    rootRunId,
    account,
    botId,
    principals,
    crossing: { sink: 'net.read', hosts: [target] },
    review: {
      reason: EGRESS_REFUSED_REASON,
      flagged: [],
      destination: target,
      words: `reach ${target}`,
      title: `Reach ${target}`,
    },
    capabilityOffer: offer,
    ...policy.cardLabels(subject),
  };
  try {
    return policy.request({
      chatId,
      requestKey: `egress-${rootRunId}-${target}`,
      payload,
      deadline,
    });
  } catch (error) {
    if (CARD_LIMITS.has((error as CodedError | null)?.code)) return null;
    throw error;
  }
}

export function egressCapabilitiesFor(
  policy: Policy,
  account: string,
  botId: string,
): CapabilityRow[] {
  return policy
    .capabilitiesFor(account, botId)
    .filter(
      (row) =>
        (row.sink === 'net.read' || row.sink === 'net.send') &&
        row.scope?.tools === undefined &&
        row.scope?.workItem === undefined,
    );
}

export function recordBlockedEgress(
  policy: Policy,
  {
    workerId = null,
    botId = null,
    chatId = null,
    jobId = null,
    host,
    reason = 'refused',
    at = Date.now(),
  }: BlockedEgress,
): number | null {
  if (typeof host !== 'string' || !host) return null;
  const now = Number.isFinite(at) ? at : Date.now();
  const row = policy.db
    .prepare(`INSERT INTO egress_audit(createdAt,jobId,workerId,botId,chatId,host,method,bytes,decision,capabilityId,reason)
      VALUES (?,?,?,?,?,?,NULL,NULL,'blocked',NULL,?)`)
    .run(now, jobId, workerId, botId, chatId, host.slice(0, 253), String(reason).slice(0, 80));
  return Number(row.lastInsertRowid);
}

export function recordCrossings(policy: Policy, rows: TunnelRecord[]) {
  const insert = policy.db
    .prepare(`INSERT INTO egress_audit(createdAt,jobId,workerId,botId,chatId,host,method,bytes,decision,capabilityId,reason,tunnelId,bytesOut,bytesIn)
      VALUES (?,?,?,?,?,?,NULL,?,'allowed',?,?,?,?,?)
      ON CONFLICT(tunnelId) WHERE tunnelId IS NOT NULL DO UPDATE SET bytes=COALESCE(excluded.bytes,bytes), bytesOut=COALESCE(excluded.bytesOut,bytesOut), bytesIn=COALESCE(excluded.bytesIn,bytesIn)`);
  const used = policy.db.prepare(
    'UPDATE capabilities SET lastUsedAt=MAX(COALESCE(lastUsedAt,0),?) WHERE id=?',
  );
  policy.store.tx(() => {
    for (const row of rows) {
      const closed =
        row.closed === true &&
        Number.isSafeInteger(row.bytesOut) &&
        Number.isSafeInteger(row.bytesIn);
      insert.run(
        row.openedAt,
        row.jobId,
        row.workerId ?? null,
        row.botId ?? null,
        row.chatId ?? null,
        String(row.host).slice(0, 253),
        closed ? row.bytesOut! + row.bytesIn! : null,
        row.capabilityId ?? null,
        String(row.reason ?? '').slice(0, 80),
        row.tunnelId,
        closed ? row.bytesOut! : null,
        closed ? row.bytesIn! : null,
      );
      if (row.capabilityId) used.run(row.openedAt, row.capabilityId);
    }
  });
}

export function egressAudit(
  policy: Policy,
  account: string,
  { botId = null, limit = 100 }: { botId?: string | null; limit?: number } = {},
): EgressAuditRow[] {
  account = capabilityAccount(account);
  const take = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 100;
  const names = new Map<string | null, string>(
    policy.store.bots().map((bot) => [bot.id, bot.name]),
  );
  const owners = policy.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bot_owners'")
    .get();
  const owner = owners
    ? "COALESCE((SELECT o.account FROM bot_owners o WHERE o.botId=e.botId), 'owner')"
    : "'owner'";
  return (
    policy.db
      .prepare(`SELECT * FROM (
        SELECT e.*,c.sink,c.dataClass,COALESCE(j.requester,c.account,CASE WHEN e.botId IS NOT NULL THEN ${owner} END) AS account FROM egress_audit e
        LEFT JOIN execution_jobs j ON j.id=e.jobId LEFT JOIN capabilities c ON c.id=e.capabilityId
      ) WHERE account=? ${botId === null ? '' : 'AND botId=?'} ORDER BY createdAt DESC,id DESC LIMIT ?`)
      .all(...(botId === null ? [account, take] : [account, botId, take])) as Omit<
      EgressAuditRow,
      'botName'
    >[]
  ).map((row) => ({ ...row, botName: names.get(row.botId) ?? 'Unknown bot' }));
}
