import { randomUUID } from 'node:crypto';
import { required } from '../access/index.ts';
import { hash } from './call-key.ts';
import { CARD_PAYLOAD_BYTES, MAX_PENDING_CARDS, CARD_LIMITS } from './card-limits.ts';
import type { CodedError } from './card-limits.ts';
import { moveCards, cardFrom, CARD_CREATION, CARD_EVENTS } from './policy-card-states.ts';
import type { CardEvent, CardMove } from './policy-card-states.ts';
import type {
  PolicyCard,
  StoredCard,
  CardPayload,
  CardRequest,
  CardOutcome,
  CrossingSubject,
  CardLabels,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { jobTrustLabels } from './request-labels.ts';

export function consumeJobCard(policy: Policy, jobId: string) {
  moveCards(policy.db, 'consume', { where: 'requestKey=?', args: [`job-${jobId}`] });
}

export function voidStalePageCards(
  policy: Policy,
  chatId: string,
  rootRunId: string | null,
  call: string,
  exact: string,
): boolean {
  return (
    moveCards(policy.db, 'invalidate', {
      where: `chatId=? AND json_extract(payload,'$.kind')='tool'
      AND json_extract(payload,'$.call')=? AND json_extract(payload,'$.rootRunId')=? AND json_extract(payload,'$.exact')<>?`,
      args: [chatId, call, rootRunId, exact],
    }) > 0
  );
}

export function voidToolCard(policy: Policy, id: string) {
  moveCards(policy.db, 'invalidate_spent', {
    where: "id=? AND json_extract(payload,'$.kind')='tool'",
    args: [id],
  });
}

export function spendToolCard(
  policy: Policy,
  chatId: string,
  rootRunId: string | null,
  exact: string,
): string | null {
  const row = policy.db
    .prepare(`SELECT id FROM policy_cards WHERE chatId=? AND status='approved' AND revision=? AND deadline>? AND json_extract(payload,'$.kind')='tool'
      AND json_extract(payload,'$.exact')=? AND json_extract(payload,'$.rootRunId')=? ORDER BY created LIMIT 1`)
    .get(chatId, policy.revision, Date.now(), exact, rootRunId) as { id: string } | undefined;
  if (!row) return null;
  return moveCards(policy.db, 'consume', {
    where: 'id=? AND revision=? AND deadline>?',
    args: [row.id, policy.revision, Date.now()],
  })
    ? row.id
    : null;
}

export function expireCards(policy: Policy, now = Date.now()): void {
  moveCards(policy.db, 'expire', { where: 'deadline<=?', args: [now] });
}

export function cards(policy: Policy, chatId?: string | null): PolicyCard[] {
  const now = Date.now();
  const scope = chatId ? 'AND chatId=?' : '',
    args = chatId ? [chatId] : [];
  const pending = policy.db
    .prepare(
      `SELECT * FROM policy_cards WHERE status='pending' AND deadline>? ${scope} ORDER BY created DESC,rowid DESC LIMIT 100`,
    )
    .all(now, ...args) as StoredCard[];
  const settled =
    pending.length < 100
      ? (policy.db
          .prepare(
            `SELECT c.*,s.settled FROM policy_cards c LEFT JOIN policy_card_settled s ON s.cardId=c.id WHERE (c.status!='pending' OR c.deadline<=?) ${scope.replace('chatId', 'c.chatId')} ORDER BY c.created DESC,c.rowid DESC LIMIT ?`,
          )
          .all(now, ...args, 100 - pending.length) as (StoredCard & { settled: number | null })[])
      : [];
  const expirable = cardFrom('expire');
  return [...pending, ...settled].map((row) => ({
    ...row,
    status:
      row.deadline <= now && expirable.includes(row.status) ? CARD_EVENTS.expire.to : row.status,
    payload: policy.withTaskState(JSON.parse(row.payload)),
  }));
}

export function withTaskState(policy: Policy, payload: CardPayload): CardPayload {
  if (payload.kind === 'task' && payload.goal && payload.granted) {
    const live = policy.goalState?.(payload.goal.workItemId);
    if (live) payload = { ...payload, goal: { ...payload.goal, ...live } };
  }
  if (!Array.isArray(payload.capabilityIds) || !payload.capabilityIds.length) return payload;
  const now = Date.now();
  const placeholders = payload.capabilityIds.map(() => '?').join(',');
  const counts = policy.db
    .prepare(
      `SELECT
        SUM(CASE WHEN revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?) THEN 1 ELSE 0 END) AS live,
        SUM(CASE WHEN revokedAt IS NOT NULL THEN 1 ELSE 0 END) AS revoked
      FROM capabilities WHERE id IN (${placeholders})`,
    )
    .get(now, ...payload.capabilityIds) as { live: number | null; revoked: number | null };
  const live = (counts.live ?? 0) > 0;
  const revoked = !live && (counts.revoked ?? 0) > 0;
  return { ...payload, live, ...(revoked ? { revoked: true } : {}) };
}

export function card(policy: Policy, id: string): PolicyCard | null {
  const row = policy.db.prepare('SELECT * FROM policy_cards WHERE id=?').get(id) as
    | StoredCard
    | undefined;
  return row ? { ...row, payload: JSON.parse(row.payload) } : null;
}

export function request(
  policy: Policy,
  { chatId, requestKey, payload, deadline, maxBytes = CARD_PAYLOAD_BYTES }: CardRequest,
): PolicyCard {
  policy.store.chat(chatId);
  required(requestKey, 'Request key', 300);
  if (!Number.isFinite(deadline) || deadline <= Date.now())
    throw new Error('Original request deadline expired.');
  const fingerprint = hash({ chatId, payload, deadline });
  const prior = policy.db
    .prepare('SELECT * FROM policy_cards WHERE requestKey=?')
    .get(requestKey) as StoredCard | undefined;
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      throw new Error('Changed action requires a fresh review.');
    return { ...prior, payload: JSON.parse(prior.payload) };
  }
  if (Buffer.byteLength(JSON.stringify(payload)) > maxBytes)
    throw Object.assign(
      new Error('This is too large to show on an approval card, so it was not run.'),
      { code: 'payload_too_large', apiCode: 'payload_too_large' },
    );
  const pending = policy.db
    .prepare("SELECT COUNT(*) AS n FROM policy_cards WHERE status='pending' AND deadline>?")
    .get(Date.now())?.n;
  if (Number(pending) >= MAX_PENDING_CARDS)
    throw Object.assign(
      new Error('Too many approvals are waiting, so this was not run. Answer some and ask again.'),
      { code: 'approval_backlog', apiCode: 'approval_backlog' },
    );
  const id = randomUUID();
  policy.db
    .prepare('INSERT INTO policy_cards VALUES (?,?,?,?,?,?,?,?,?)')
    .run(
      id,
      chatId,
      requestKey,
      fingerprint,
      policy.revision,
      JSON.stringify(payload),
      CARD_CREATION.ask,
      deadline,
      Date.now(),
    );
  return policy.card(id)!;
}

export function settleCard(policy: Policy, id: string, event: CardEvent, extra: CardMove = {}) {
  if (!moveCards(policy.db, event, { where: 'id=?', args: [id], ownEffect: true, ...extra }))
    throw new Error('Review is stale, settled, expired or cancelled.');
}

export function recordDwell(policy: Policy, cardId: unknown, dwellMs: unknown) {
  if (
    typeof cardId !== 'string' ||
    !cardId ||
    !Number.isSafeInteger(dwellMs) ||
    (dwellMs as number) < 0 ||
    (dwellMs as number) > 86_400_000
  )
    return;
  policy.db
    .prepare('INSERT OR IGNORE INTO policy_card_dwell VALUES (?,?)')
    .run(cardId, dwellMs as number);
}

export function outcome(policy: Policy, id: string): CardOutcome | null {
  const row = policy.db.prepare('SELECT result FROM policy_outcomes WHERE cardId=?').get(id) as
    | { result: string }
    | undefined;
  return row ? JSON.parse(row.result) : null;
}

export function cardLabels(policy: Policy, job: Partial<CrossingSubject>): { labels?: CardLabels } {
  const labels = jobTrustLabels(job);
  return labels.integrity === 'untrusted' || labels.sources.length ? { labels } : {};
}

export function cardRefused(policy: Policy, error: unknown) {
  if (!CARD_LIMITS.has((error as CodedError | null)?.code)) throw error;
  return {
    decision: 'deny',
    reason: (error as CodedError).message,
    code: (error as CodedError).code as string,
    revision: policy.revision,
  };
}

export function invalidateComputer(policy: Policy, workerId: string) {
  moveCards(policy.db, 'invalidate', {
    where: "json_extract(payload,'$.computer.id')=?",
    args: [workerId],
  });
}

export function awaitsPersonOnComputer(policy: Policy, jobId: unknown): boolean {
  if (typeof jobId !== 'string' || !jobId) return false;
  return !!policy.db
    .prepare(`SELECT 1 FROM policy_cards WHERE status='pending' AND deadline>? AND (
        json_extract(payload,'$.cloudJobId')=?
        OR (json_extract(payload,'$.kind')='tool' AND json_extract(payload,'$.tool')='cloud_action' AND json_extract(payload,'$.args.jobId')=?)) LIMIT 1`)
    .get(policy.now(), jobId, jobId);
}

export function jobReview(policy: Policy, jobId: string) {
  return (
    (
      policy.db
        .prepare('SELECT status FROM policy_cards WHERE requestKey=?')
        .get(`job-${jobId}`) as Pick<StoredCard, 'status'> | undefined
    )?.status ?? null
  );
}

export function cancelJob(policy: Policy, jobId: string) {
  moveCards(policy.db, 'cancel', { where: "json_extract(payload,'$.jobId')=?", args: [jobId] });
}

export function cancelChat(policy: Policy, chatId: string) {
  moveCards(policy.db, 'cancel', { where: 'chatId=?', args: [chatId] });
}

export function carry(policy: Policy, chatId: string, deadline: number, until: number) {
  return policy.db
    .prepare(
      "UPDATE policy_cards SET deadline=? WHERE chatId=? AND deadline=? AND status IN ('pending','approved') AND json_extract(payload,'$.kind')<>'secret_fill' AND COALESCE(json_extract(payload,'$.tool'),'') NOT IN ('public_research','phone_call_outbound')",
    )
    .run(until, chatId, deadline).changes;
}
