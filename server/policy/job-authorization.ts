import { randomUUID } from 'node:crypto';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { readOnlyCliTarget, reviewJobSecrets, shellCrossing } from '../computers/index.ts';
import { capabilityLost, normalizeLabel } from '../trust/index.ts';
import { hash } from './call-key.ts';
import { capabilityOfferFor } from './capability-offers.ts';
import { CARD_PAYLOAD_BYTES } from './card-limits.ts';
import { jobEffect } from './effects.ts';
import { moveCards, isDeadCard, CARD_CREATION } from './policy-card-states.ts';
import type {
  PolicyJob,
  Effect,
  StoredCard,
  CardPayload,
  PolicyCard,
  CapabilityRow,
  CardComputer,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { jobTrustLabels } from './request-labels.ts';
import { exactCommandRule } from './rule-validation.ts';
import { createsOwnPrivate } from './tool-sinks.ts';
import type { Crossing } from './tool-sinks.ts';

function crossingWords(crossing: Crossing): string {
  const targets = [...(crossing.recipients ?? []), ...(crossing.hosts ?? [])];
  if (crossing.sink === 'net.send')
    return targets.length ? `send to ${targets.join(', ')}` : 'send data out';
  return targets.length ? `read from ${targets.join(', ')}` : 'reach the network';
}

export function authorizeJob(policy: Policy, job: PolicyJob) {
  if (job.input.kind === 'shell' && job.deadline <= Date.now()) {
    const expired =
      moveCards(policy.db, 'expire', { where: 'requestKey=?', args: [`job-${job.id}`] }) ||
      policy.db
        .prepare("SELECT 1 FROM policy_cards WHERE requestKey=? AND status='expired'")
        .get(`job-${job.id}`);
    return {
      decision: 'deny',
      reason: expired
        ? 'The approval timed out, so the command was denied.'
        : 'Original job deadline expired.',
      ...(expired ? { cardStatus: 'expired' } : { reasonCode: 'deadline' }),
      revision: policy.revision,
    };
  }
  if (job.deadline <= Date.now())
    return {
      decision: 'deny',
      reason: 'Original job deadline expired.',
      reasonCode: 'deadline',
      revision: policy.revision,
    };
  const chat = policy.store.chat(job.chatId);
  if (chat.botId !== job.botId)
    return {
      decision: 'deny',
      reason: 'Job conversation ownership changed.',
      revision: policy.revision,
    };
  let effect: Effect = jobEffect(job.input);
  if (
    createsOwnPrivate(job.input.operation as string) &&
    jobTrustLabels(job).confidentiality === 'secret'
  )
    effect = { action: 'connector_write', resource: job.input.operation };
  const principals: string[] = [
    ...new Set([...chat.lineage, job.botId, ...JSON.parse(job.principals)]),
  ];
  if (job.input.kind === 'shell') return policy.authorizeShell(job, effect, principals);
  if (job.input.kind === 'page') return policy.authorizePage(job, principals);
  const previous = policy.db
    .prepare('SELECT id,status,revision FROM policy_cards WHERE requestKey=?')
    .get(`job-${job.id}`) as Pick<StoredCard, 'id' | 'status' | 'revision'> | undefined;
  if (previous?.status === 'applied')
    return previous.revision === policy.revision
      ? { decision: 'allow', reason: 'You allowed this exact action.', revision: policy.revision }
      : {
          decision: 'deny',
          reason: 'Rules changed, so this review no longer applies.',
          revision: policy.revision,
        };
  if (previous && isDeadCard(previous.status))
    return {
      decision: 'deny',
      reason:
        'Original review was invalidated; a new rule cannot retroactively activate this task.',
      cardStatus: previous.status,
      revision: policy.revision,
    };
  const result = policy.decide(effect, principals);
  if (result.decision !== 'ask') return result;
  const payload: CardPayload = {
    kind: 'job',
    jobId: job.id,
    effect,
    input: job.input,
    principals,
    ...policy.cardLabels(job),
  };
  if (effect.action.startsWith('file_') && principals.length === 1 && !result.ruleId)
    payload.rememberRule = {
      scope: 'global',
      botId: job.botId,
      action: effect.action,
      decision: 'allow',
      workspaceId: effect.workspaceId,
      path: effect.path,
    };
  let card: PolicyCard;
  try {
    card = previous
      ? policy.card(previous.id)!
      : policy.request({
          chatId: job.chatId,
          requestKey: `job-${job.id}`,
          payload,
          deadline: policy.approvalDeadline(job),
        });
  } catch (error) {
    return policy.cardRefused(error);
  }
  return {
    ...result,
    decision:
      card.status === 'approved' && card.revision === policy.revision
        ? 'allow'
        : isDeadCard(card.status)
          ? 'deny'
          : 'ask',
    cardId: card.id,
    deadline: card.deadline,
  };
}

export function approvalDeadline(
  policy: Policy,
  job: Pick<PolicyJob, 'deadline' | 'created'>,
): number {
  return Math.max(
    job.deadline,
    (Number.isFinite(job.created) ? job.created! : policy.now()) + policy.approvalWindowMs,
  );
}

export function authorizePage(policy: Policy, job: PolicyJob, principals: string[]) {
  const level = policy.computers?.level(job.input.workerId) ?? 'off';
  const trust = policy.decideCrossing(
    job,
    { sink: 'local_read', proven: true },
    principals,
    level,
    { decision: 'allow', revision: policy.revision },
  );
  if (trust.decision === 'allow')
    return { decision: 'allow', reason: trust.reason, revision: policy.revision };
  return {
    decision: 'deny',
    reason:
      trust.decision === 'ask'
        ? 'This computer asks before every command, so Botroom cannot read a page from it. Its owner can set it to Full access in Settings → Computers, or you can send the page as html.'
        : trust.reason,
    ruleId: trust.ruleId ?? null,
    revision: policy.revision,
  };
}

export function authorizeShell(
  policy: Policy,
  job: PolicyJob,
  effect: Effect,
  principals: string[],
) {
  const workerId = job.input.workerId;
  const level = policy.computers?.level(workerId) ?? 'off';
  const admitted = job.capabilityId ? policy.capability(job.capabilityId) : null;
  const lost = job.capabilityId ? capabilityLost(admitted as CapabilityRow, Date.now()) : null;
  if (lost)
    return {
      decision: 'deny',
      reason: lost,
      ...(admitted?.revokedAt != null ? { code: 'capability_revoked' } : {}),
      revision: policy.revision,
    };
  const previous = policy.db
    .prepare('SELECT id,status,revision FROM policy_cards WHERE requestKey=?')
    .get(`job-${job.id}`) as Pick<StoredCard, 'id' | 'status' | 'revision'> | undefined;
  if (previous) {
    if (
      ['approved', 'applied'].includes(previous.status) &&
      previous.revision === policy.revision &&
      level !== 'off'
    )
      return {
        decision: 'allow',
        reason: 'You allowed this exact command.',
        cardId: previous.id,
        cardStatus: 'approved',
        revision: policy.revision,
      };
    const status =
      previous.status === 'applied' && previous.revision !== policy.revision
        ? 'invalidated'
        : previous.status;
    if (isDeadCard(status)) {
      const why = {
        denied: 'You denied this command.',
        expired: 'The approval timed out, so the command was denied.',
        cancelled: 'The review was cancelled.',
        invalidated: 'Rules or computer access changed, so this review no longer applies.',
      }[status as 'denied' | 'expired' | 'cancelled' | 'invalidated'];
      return {
        decision: 'deny',
        reason: why,
        cardId: previous.id,
        cardStatus: status,
        revision: policy.revision,
      };
    }
  }
  const rules = policy.decideComputerRun(effect, principals, level, { botId: job.botId });
  const secrets =
    policy.secrets && rules.decision !== 'deny'
      ? reviewJobSecrets(policy.secrets, job.input.command as string, {
          account: job.requester,
          botId: job.botId,
        })
      : null;
  const dispatched = !!job.dispatchedAt;
  if (!dispatched && secrets?.decision === 'deny')
    return {
      decision: 'deny',
      reason: secrets.reasons[0],
      reasonCode: 'secret_unavailable',
      revision: policy.revision,
    };
  if (level !== 'off' && !secrets?.refs.length && policy.preAuthorizedShell?.(job) === true)
    return {
      decision: 'allow',
      reason: 'Authorized via approved mail send.',
      ruleId: null,
      revision: policy.revision,
    };
  const baseCrossing = shellCrossing(job.input.command, job.input.cwd ?? null);
  const readOnlyCli =
    baseCrossing.sink === 'net.read' &&
    rules.decision === 'allow' &&
    !secrets?.refs.length &&
    readOnlyCliTarget(job.input.command);
  const ownSet =
    baseCrossing.sink === 'net.send' &&
    baseCrossing.opaque !== true &&
    baseCrossing.unshown !== true &&
    Array.isArray(baseCrossing.recipients) &&
    baseCrossing.recipients.length > 0
      ? new Set(
          (policy.ownAddresses?.(job.requester ?? WORKSPACE_OWNER) ?? []).map((address) =>
            address.trim().toLowerCase(),
          ),
        )
      : null;
  const ownMailSend = Boolean(
    ownSet &&
    ownSet.size > 0 &&
    baseCrossing.recipients!.every((recipient) => ownSet.has(recipient.toLowerCase())) &&
    !secrets?.refs.length &&
    level === 'full' &&
    rules.decision !== 'deny' &&
    !rules.ruleId,
  );
  const ownAccount =
    ownMailSend ||
    (baseCrossing.sink === 'net.read' &&
      rules.decision === 'allow' &&
      (readOnlyCli ||
        (baseCrossing.opaque !== true &&
          (secrets?.declaredDirectRead === true || (dispatched && !!secrets?.refs.length)))));
  const crossing = {
    ...baseCrossing,
    ...(readOnlyCli ? { opaque: false } : {}),
    ...(ownAccount ? { ownAccount: true } : {}),
    ...(job.capabilityId ? { capabilityId: job.capabilityId } : {}),
  };
  const parsedLabels = (() => {
    if (!job.labels) return null;
    try {
      return JSON.parse(job.labels) as {
        confidentiality?: string;
        sources?: { kind?: string }[];
      };
    } catch {
      return null;
    }
  })();
  const sameCommandRetry =
    rules.decision === 'allow' &&
    crossing.sink === 'net.read' &&
    typeof job.workItem === 'string' &&
    job.workItem.length > 0 &&
    normalizeLabel(parsedLabels).confidentiality !== 'secret' &&
    (parsedLabels?.sources ?? []).every((source) => source.kind === 'command') &&
    Boolean(
      policy.db
        .prepare(
          "SELECT 1 FROM execution_jobs WHERE id<>? AND chatId=? AND botId=? AND workItem=? AND status='failed' AND dispatchedAt IS NOT NULL AND json_extract(input,'$.kind')='shell' AND json_extract(input,'$.command')=? AND IFNULL(json_extract(input,'$.workerId'),'')=? AND IFNULL(json_extract(input,'$.workspaceId'),'')=? LIMIT 1",
        )
        .get(
          job.id,
          job.chatId,
          job.botId,
          job.workItem,
          String(job.input.command ?? ''),
          String(job.input.workerId ?? ''),
          String(job.input.workspaceId ?? ''),
        ),
    );
  const subjectJob = sameCommandRetry
    ? {
        ...job,
        untrusted: 0,
        labels: JSON.stringify({ integrity: 'trusted', confidentiality: 'public', sources: [] }),
      }
    : job;
  const trust = policy.decideCrossing(subjectJob, crossing, principals, level, rules);
  const held = !dispatched && secrets?.decision === 'ask' && trust.decision !== 'deny';
  const decision = held ? 'ask' : trust.decision;
  const secretReason = held
    ? `Uses a saved secret outside its declared use. ${secrets!.reasons.join(' ')}`
    : null;
  const reason = held
    ? trust.decision === 'ask'
      ? `${trust.reason} ${secretReason}`
      : secretReason
    : trust.reason;
  const flagged = [...trust.flagged, ...(held ? secrets!.reasons : [])];
  const ruleId = trust.ruleId ?? null;
  if (decision === 'allow') {
    const refused = trust.capabilityId ? policy.recordCrossing(job, crossing, trust) : null;
    if (refused) return { decision: 'deny', reason: refused, revision: policy.revision };
    return {
      decision: 'allow',
      reason,
      ruleId,
      ...(trust.capabilityId ? { capabilityId: trust.capabilityId } : {}),
      revision: policy.revision,
    };
  }
  if (decision === 'deny') {
    if (trust.step === 2 && ruleId && ['net.read', 'net.send'].includes(crossing.sink)) {
      const words = crossingWords(crossing);
      policy.recordBlocked(job, {
        effect,
        principals,
        level,
        blocked: { crossing: words },
        reason: trust.reason,
        ruleId,
      });
      return {
        decision: 'deny',
        reason: `Blocked by your rule: ${words}.`,
        ruleId,
        reasonCode: 'blocked_destination',
        revision: policy.revision,
      };
    }
    return {
      decision: 'deny',
      reason,
      ruleId,
      ...(trust.capabilityId ? { capabilityId: trust.capabilityId } : {}),
      revision: policy.revision,
    };
  }
  if (job.workerId)
    return {
      decision: 'deny',
      reason: 'Rules or computer access changed after this command started.',
      revision: policy.revision,
    };
  const rememberRule =
    !held && trust.step === 10 && level === 'full' && !rules.namesNetwork
      ? exactCommandRule(job)
      : null;
  const capabilityOffer =
    !held && trust.step === 9 ? capabilityOfferFor(crossing, trust.dataClass) : null;
  const payload = {
    kind: 'job',
    jobId: job.id,
    effect,
    input: job.input,
    principals,
    computer: policy.cardComputer(workerId, level),
    review: { reason, flagged, ruleId },
    ...(rememberRule ? { rememberRule } : {}),
    ...(capabilityOffer ? { capabilityOffer } : {}),
    ...policy.cardLabels(job),
  };
  let card: PolicyCard;
  try {
    card = previous
      ? policy.card(previous.id)!
      : policy.request({
          chatId: job.chatId,
          requestKey: `job-${job.id}`,
          payload,
          deadline: policy.approvalDeadline(job),
        });
  } catch (error) {
    return policy.cardRefused(error);
  }
  return {
    decision: card.status === 'approved' && card.revision === policy.revision ? 'allow' : 'ask',
    reason,
    flagged,
    ruleId,
    cardId: card.id,
    cardStatus: card.status,
    deadline: card.deadline,
    revision: policy.revision,
  };
}

export function cardComputer(
  policy: Policy,
  workerId: string | undefined,
  level: string,
): CardComputer {
  return {
    id: workerId,
    name: policy.computers?.name(workerId) ?? 'Unknown computer',
    access: level,
    boundary: level === 'full' ? 'approval-only' : 'none',
  };
}

export function recordBlocked(
  policy: Policy,
  job: PolicyJob,
  {
    effect,
    principals,
    level,
    blocked,
    reason,
    ruleId,
  }: {
    effect: Effect;
    principals: string[];
    level: string;
    blocked: { crossing: string };
    reason: string;
    ruleId: string | null;
  },
) {
  const payload = {
    kind: 'job',
    jobId: job.id,
    effect,
    input: job.input,
    principals,
    computer: policy.cardComputer(job.input.workerId, level),
    review: { reason, flagged: [], ruleId },
    blocked,
    ...policy.cardLabels(job),
  };
  if (Buffer.byteLength(JSON.stringify(payload)) > CARD_PAYLOAD_BYTES) return;
  const now = Date.now(),
    id = randomUUID(),
    requestKey = `blocked-${job.id}`;
  const inserted = policy.db
    .prepare('INSERT OR IGNORE INTO policy_cards VALUES (?,?,?,?,?,?,?,?,?)')
    .run(
      id,
      job.chatId,
      requestKey,
      hash({ chatId: job.chatId, payload, deadline: now }),
      policy.revision,
      JSON.stringify(payload),
      CARD_CREATION.record_refusal,
      now,
      now,
    );
  if (inserted.changes)
    policy.db.prepare('INSERT OR IGNORE INTO policy_card_settled VALUES (?,?)').run(id, now);
}
