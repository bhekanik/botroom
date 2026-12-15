import { WORKSPACE_OWNER } from '../access/index.ts';
import { COMPOSIO_HOST } from '../connectors/index.ts';
import type { LabelSource } from '../trust/index.ts';
import { CARD_LIMITS } from './card-limits.ts';
import type { CodedError } from './card-limits.ts';
import { grantExpiry, GRANT_EXPIRIES } from './grant-expiry.ts';
import type {
  TaskProposal,
  StoredCard,
  TaskCardPayload,
  StoredCapability,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { markedRequest } from './request-labels.ts';
import { parseTaskLines, lineOrigin, lineScope } from './task-card.ts';
import { GOAL_DEFAULT, goalSubject, goalTerms } from './goal-cards.ts';
import type { GoalChoice } from './goal-cards.ts';
import type { CardLine, TaskLine } from './task-card.ts';

export function proposeTaskCard(
  policy: Policy,
  {
    chatId,
    botId,
    account = WORKSPACE_OWNER,
    principals,
    rootRunId,
    intent,
    lines,
    trust = {},
    deadline,
    goal: goalInput,
    ownComputer = false,
  }: TaskProposal,
) {
  if (typeof rootRunId !== 'string' || !rootRunId)
    throw new Error('A task card belongs to a request.');
  if (trust.initiative === true || (trust.unattended === true && trust.scheduled !== true))
    throw new Error(
      'This run cannot propose a plan. Finish what needs no new destination, then say what you need.',
    );
  const goal = goalInput === undefined ? null : goalSubject(goalInput);
  const requestKey = goal ? `goal-${goal.workItemId}-${rootRunId}` : `task-${rootRunId}`;
  const prior = policy.db
    .prepare('SELECT id,status FROM policy_cards WHERE requestKey=?')
    .get(requestKey) as Pick<StoredCard, 'id' | 'status'> | undefined;
  if (prior)
    return {
      status:
        prior.status === 'pending'
          ? 'needs_owner_approval'
          : prior.status === 'denied'
            ? 'declined'
            : prior.status === 'applied'
              ? 'approved'
              : prior.status,
      card: policy.card(prior.id),
    };
  const parsed = goal && Array.isArray(lines) && !lines.length ? [] : parseTaskLines(lines);
  const request = policy.store.requestLabels(rootRunId) ?? {
    integrity: 'untrusted',
    confidentiality: 'private',
    sources: [],
  };
  const marked = markedRequest({ labels: request, untrusted: trust.untrusted });
  if (request.confidentiality === 'secret' && parsed.some((line) => line.sink === 'net.send'))
    throw new Error('This request holds a secret, so no send can be planned. Do not send it.');
  const hasSend = parsed.some((line) => line.sink === 'net.send');
  const later = {
    integrity: 'untrusted',
    confidentiality: request.confidentiality === 'public' ? 'private' : request.confidentiality,
    sources: (request.sources ?? []) as LabelSource[],
  };
  const subject = {
    id: null,
    chatId,
    botId,
    requester: account,
    labels: JSON.stringify(later),
    untrusted: 1,
    unattended: 0,
  };
  const owner = {
    hosts: policy.given.ownerHosts(rootRunId),
    recipients: policy.given.ownerRecipients(rootRunId),
  };
  const token = policy.tokenOf(rootRunId);
  const connectedRead = (host: string): string | null => {
    if (policy.homeHost?.(account)?.toLowerCase() === host) return 'home_assistant';
    if (host === COMPOSIO_HOST) return 'your connected app tool';
    return policy.connectedReadTool?.(account, host) ?? null;
  };
  const asking: CardLine[] = [],
    skipped: (TaskLine & { reason: string })[] = [];
  for (const line of parsed) {
    if (line.sink === 'net.read' && !line.address && request.confidentiality !== 'secret') {
      const tools = line.hosts.map(connectedRead);
      if (tools.length && tools.every((tool): tool is string => typeof tool === 'string')) {
        skipped.push({
          ...line,
          reason: `This account is already connected and needs no plan card. Call ${[...new Set(tools)].join(' or ')} directly.`,
        });
        continue;
      }
    }
    if (
      line.sink === 'net.read' &&
      !line.address &&
      line.hosts.every(
        (host) =>
          policy.given.hostIsGiven(rootRunId, host, later) ||
          policy.given.sitesNamed(rootRunId, host, later),
      ) &&
      !line.hosts.every((host) => policy.given.hostIsGiven(rootRunId, host, later))
    ) {
      skipped.push({
        ...line,
        reason:
          'The person named pages on this site: those are read without a card, and any other page asks when it is read.',
      });
      continue;
    }
    const crossing = {
      sink: line.sink,
      ...(line.recipients ? { recipients: line.recipients } : { hosts: line.hosts }),
      ...(line.methods ? { methods: line.methods } : {}),
      ...(line.address ? { url: line.address } : {}),
      workItem: rootRunId,
      ...(line.sink === 'net.read' &&
      line.hosts.every((host) => policy.given.hostIsGiven(rootRunId, host, later))
        ? { given: true }
        : {}),
    };
    const decided = policy.decideCrossing(subject, crossing, principals, null, null);
    if (decided.decision === 'deny') throw new Error(decided.reason);
    if (decided.decision === 'allow') skipped.push({ ...line, reason: decided.reason });
    else if (
      line.sink === 'net.read' &&
      !goal &&
      !token &&
      decided.step === 9 &&
      request.confidentiality !== 'secret' &&
      ownComputer
    ) {
      skipped.push({
        ...line,
        reason:
          'Public websites need no plan card: use web_search, web_read or your own browser directly.',
      });
    } else if (
      line.sink === 'net.read' &&
      !goal &&
      !token &&
      !hasSend &&
      !line.address &&
      decided.step === 9 &&
      request.confidentiality === 'public'
    ) {
      skipped.push({
        ...line,
        reason: 'Reading public websites needs no plan card: use web_search and web_read directly.',
      });
    } else
      asking.push({
        ...line,
        origin: lineOrigin(line, owner, { marked, token }),
        ...(token ? { token } : {}),
      });
  }
  if (!asking.length && !goal) return { status: 'none_needed', skipped };
  const payload = {
    kind: 'task',
    rootRunId,
    account,
    botId,
    principals,
    intent: typeof intent === 'string' ? intent.trim().slice(0, 300) : '',
    marked,
    lines: asking,
    ...(goal ? { goal: { ...goal, ...GOAL_DEFAULT } } : {}),
    ...policy.cardLabels({
      ...subject,
      labels: JSON.stringify(request),
      untrusted: marked ? 1 : 0,
    }),
  };
  try {
    return {
      status: 'needs_owner_approval',
      card: policy.request({ chatId, requestKey, payload, deadline }),
      skipped,
    };
  } catch (error) {
    if (CARD_LIMITS.has((error as CodedError | null)?.code))
      throw new Error((error as CodedError).message);
    throw error;
  }
}

export function applyTaskCard(
  policy: Policy,
  payload: TaskCardPayload,
  account: string,
  choice?: GoalChoice,
  cardId?: string,
) {
  const capabilityIds: string[] = [];
  let expiresAt: number | null = null;
  const goal = payload.goal ? goalTerms(payload.goal, choice, policy.now()) : null;
  if (goal && !policy.applyGoal) throw new Error('Goals are unavailable, so nothing was approved.');
  for (const line of payload.lines) {
    const sinkExpiry = grantExpiry(line.sink, 'private', GRANT_EXPIRIES[line.sink].private.default);
    const expiry = goal ? Math.min(sinkExpiry ?? goal.endsAt, goal.endsAt) : sinkExpiry;
    const capability = policy.grantCapability({
      account,
      botId: payload.botId,
      sink: line.sink,
      scope: lineScope(line, payload.rootRunId),
      dataClass: 'private',
      expiresAt: expiry,
      createdBy: account,
    });
    capabilityIds.push(capability.id);
    expiresAt =
      expiresAt === null
        ? capability.expiresAt
        : Math.min(expiresAt, capability.expiresAt as number);
  }
  if (goal)
    policy.applyGoal!({
      goal,
      rootRunId: payload.rootRunId,
      botId: payload.botId,
      account,
      cardId: cardId ?? '',
    });
  return { decision: 'allow', capabilityIds, expiresAt, ...(goal ? { goal } : {}) };
}

export function endIdleTasks(policy: Policy) {
  const roots = (
    policy.db
      .prepare(
        "SELECT DISTINCT json_extract(scope,'$.workItem') AS root FROM capabilities WHERE revokedAt IS NULL AND json_extract(scope,'$.workItem') IS NOT NULL",
      )
      .all() as { root: string }[]
  ).map((row) => row.root);
  const hasTable = (name: string) =>
    !!policy.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const waiting = ['action_continuations', 'native_continuations', 'run_follow_through'].filter(
    hasTable,
  );
  const open = (root: string) =>
    !!policy.goalLive?.(root) ||
    !!policy.delegatedOpen?.(root) ||
    !!policy.db.prepare("SELECT 1 FROM runs WHERE rootRunId=? AND status='running'").get(root) ||
    !!policy.db
      .prepare(
        "SELECT 1 FROM policy_cards WHERE status='pending' AND json_extract(payload,'$.rootRunId')=?",
      )
      .get(root) ||
    waiting.some(
      (table) =>
        !!policy.db
          .prepare(
            `SELECT 1 FROM ${table} WHERE rootRunId=? AND status IN ('pending','submitting','observing')`,
          )
          .get(root),
    );
  const closed = new Set(roots.filter((root) => !open(root)));
  const ended: string[] = [];
  for (const root of closed) if (policy.idleTasks.has(root)) ended.push(root);
  policy.idleTasks = closed;
  for (const root of ended) endTask(policy, root);
  return ended;
}

export function endTask(policy: Policy, root: string) {
  policy.db
    .prepare(
      "UPDATE policy_cards SET payload=json_set(payload,'$.taskEnded',json('true')) WHERE json_extract(payload,'$.kind')='task' AND json_extract(payload,'$.rootRunId')=?",
    )
    .run(root);
  for (const row of policy.db
    .prepare(
      "SELECT id,account FROM capabilities WHERE revokedAt IS NULL AND json_extract(scope,'$.workItem')=?",
    )
    .all(root) as Pick<StoredCapability, 'id' | 'account'>[])
    policy.revokeCapability({ id: row.id, account: row.account });
}
