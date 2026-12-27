import { WORKSPACE_OWNER } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';

type Card = { chatId: string; target: string; at?: unknown };
type Text = string | null | undefined;

const field = (db: DatabaseSync, sql: string, ...args: (string | number)[]) =>
  (db.prepare(sql).get(...args) as { value?: Text } | undefined)?.value ?? null;

const askerOfRoot = (db: DatabaseSync, rootRunId: Text) =>
  rootRunId
    ? (field(db, 'SELECT account AS value FROM run_requesters WHERE rootRunId=?', rootRunId) ??
      WORKSPACE_OWNER)
    : null;

const rootOfTask = (db: DatabaseSync, key: Text) => {
  const rest = key ? /^[a-z]+-(.+)$/.exec(key)?.[1] : undefined;
  return rest
    ? (field(db, 'SELECT rootRunId AS value FROM run_tools WHERE taskId=?', rest) ??
        field(db, 'SELECT rootRunId AS value FROM runs WHERE id=?', rest))
    : null;
};

const rootOfKey = (db: DatabaseSync, chatId: string, key: Text) =>
  rootOfTask(db, key) ??
  (key
    ? field(
        db,
        "SELECT rootRunId AS value FROM runs WHERE chatId=? AND ? LIKE 'egress-' || rootRunId || '-%' LIMIT 1",
        chatId,
        key,
      )
    : null);

const askerOfJob = (db: DatabaseSync, jobId: Text) =>
  jobId ? field(db, 'SELECT requester AS value FROM execution_jobs WHERE id=?', jobId) : null;

function askerOfPolicyCard(db: DatabaseSync, chatId: string, id: string) {
  const row = db.prepare('SELECT requestKey,payload FROM policy_cards WHERE id=?').get(id) as
    | { requestKey: string; payload: string }
    | undefined;
  if (!row) return null;
  let payload: { rootRunId?: unknown; jobId?: unknown } = {};
  try {
    payload = JSON.parse(row.payload) ?? {};
  } catch {
    payload = {};
  }
  if (typeof payload.rootRunId === 'string') return askerOfRoot(db, payload.rootRunId);
  if (typeof payload.jobId === 'string') return askerOfJob(db, payload.jobId);
  return askerOfRoot(db, rootOfKey(db, chatId, row.requestKey));
}

function askerAtTheTime(db: DatabaseSync, { chatId, at }: Card) {
  const when = typeof at === 'number' && Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER;
  return field(
    db,
    'SELECT COALESCE(q.account,?) AS value FROM runs r LEFT JOIN run_requesters q ON q.rootRunId=r.rootRunId WHERE r.chatId=? AND r.created<=? ORDER BY r.created DESC, r.rowid DESC LIMIT 1',
    WORKSPACE_OWNER,
    chatId,
    when,
  );
}

function linkedAsker(db: DatabaseSync, card: Card): string | null | undefined {
  const { target, chatId } = card;
  const after = (prefix: string) => target.slice(prefix.length);
  if (target.startsWith('intent-'))
    return askerOfRoot(
      db,
      field(db, 'SELECT rootRunId AS value FROM intent_questions WHERE id=?', after('intent-')),
    );
  if (target.startsWith('credential-'))
    return askerOfRoot(
      db,
      field(
        db,
        'SELECT rootRunId AS value FROM credential_requests WHERE id=?',
        after('credential-'),
      ),
    );
  if (target.startsWith('computer-'))
    return (
      field(
        db,
        'SELECT account AS value FROM cloud_binding_requesters WHERE id=?',
        after('computer-'),
      ) ?? WORKSPACE_OWNER
    );
  if (target.startsWith('policy-')) return askerOfPolicyCard(db, chatId, after('policy-'));
  if (target.startsWith('setting-'))
    return askerOfRoot(
      db,
      rootOfTask(
        db,
        field(db, 'SELECT requestId AS value FROM setting_cards WHERE id=?', after('setting-')),
      ),
    );
  if (target.startsWith('approval-'))
    return askerOfJob(
      db,
      field(db, 'SELECT jobId AS value FROM execution_approvals WHERE id=?', after('approval-')),
    );
  if (target.startsWith('skill-'))
    return field(db, 'SELECT account AS value FROM skill_proposals WHERE id=?', after('skill-'));
  if (target.startsWith('schedule-change-'))
    return field(
      db,
      'SELECT account AS value FROM schedule_changes WHERE id=?',
      after('schedule-change-'),
    );
  return undefined;
}

export function cardAsker(db: DatabaseSync, card: Card): string | null {
  return linkedAsker(db, card) ?? askerAtTheTime(db, card);
}
