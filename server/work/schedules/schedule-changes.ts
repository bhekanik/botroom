import { createHash, randomUUID } from 'node:crypto';
import { required } from '../../access/index.ts';
import { answerChange, changeTransitions, settleChangeApply } from './schedule-lifecycle.ts';
import { describeSpec, keepScript, normalizeSpec } from './schedule-spec.ts';
import type { Automation } from './automation.ts';
import type { ChangeStatus } from './schedule-lifecycle.ts';
import type {
  ChangeCard,
  ChangeRequest,
  ChangeRow,
  PreparedChange,
  ScheduleState,
  StoredChange,
} from './schedule-records.ts';

type ScheduleChangeHost = Pick<
  Automation,
  | 'db'
  | 'now'
  | 'store'
  | 'list'
  | 'state'
  | 'preview'
  | 'revision'
  | 'setState'
  | 'prepareChanges'
  | 'applyChanges'
  | 'changeView'
  | 'settleChange'
>;

export function prepareChanges(
  automation: ScheduleChangeHost,
  changes: unknown,
): [PreparedChange, ...PreparedChange[]] {
  if (!Array.isArray(changes) || !changes.length || changes.length > 10)
    throw new Error('Send 1-10 schedule changes.');
  const seen = new Set<string>();
  let botId: string | null = null;
  return changes.map((change: ChangeRequest): PreparedChange => {
    if (!change || typeof change !== 'object' || Array.isArray(change))
      throw new Error('Each change needs a scheduleId and an action.');
    const { scheduleId, action } = change;
    if (!['pause', 'resume', 'edit', 'delete'].includes(action))
      throw new Error('Choose pause, resume, edit or delete.');
    if (typeof scheduleId !== 'string' || seen.has(scheduleId))
      throw new Error('Name each schedule once, by its id.');
    seen.add(scheduleId);
    const schedule = automation.list().find((s) => s.id === scheduleId);
    if (!schedule) throw new Error(`Schedule ${String(scheduleId).slice(0, 80)} not found.`);
    if (botId !== null && schedule.botId !== botId)
      throw new Error('Change one bot’s schedules at a time.');
    botId = schedule.botId;
    const before = automation.state(scheduleId) as ScheduleState;
    let after: ScheduleState | null = null;
    if (action === 'pause') after = { ...before, enabled: false };
    if (action === 'resume') after = { ...before, enabled: true };
    if (action === 'edit') {
      if (change.prompt === undefined && change.spec === undefined)
        throw new Error('An edit needs a new prompt, a new schedule, or both.');
      const spec =
        change.spec === undefined
          ? before.spec
          : normalizeSpec(keepScript(change.spec, before.spec), {
              timezone: before.spec.timezone ?? automation.store.settings().timezone,
            });
      after = {
        ...before,
        prompt:
          change.prompt === undefined
            ? before.prompt
            : required(change.prompt, 'Scheduled prompt', 16000),
        spec,
      };
      if (!automation.preview(spec).length)
        throw new Error('That schedule has no future occurrence.');
    }
    if (
      action === 'resume' &&
      before.spec.type === 'once' &&
      !automation.preview(before.spec).length
    )
      throw new Error('This one-time schedule has expired. Create a new future occurrence.');
    return {
      scheduleId,
      botId: schedule.botId,
      chatId: schedule.chatId,
      action,
      revision: schedule.revision,
      before,
      after,
    };
  }) as [PreparedChange, ...PreparedChange[]];
}
export function applyChanges(
  automation: ScheduleChangeHost,
  prepared: Pick<PreparedChange, 'scheduleId' | 'action' | 'revision' | 'before' | 'after'>[],
  { actor, reviewed }: { actor: string; reviewed: boolean },
) {
  const ownTransaction = !automation.db.isTransaction;
  if (ownTransaction) automation.db.exec('BEGIN IMMEDIATE');
  try {
    const applied = prepared.map((change) => {
      if (
        automation.revision(change.scheduleId) !== change.revision ||
        JSON.stringify(automation.state(change.scheduleId)) !== JSON.stringify(change.before)
      ) {
        throw Object.assign(
          new Error('A schedule changed after these changes were prepared. Nothing was changed.'),
          { status: 409, stale: true },
        );
      }
      const result = automation.setState(change.scheduleId, change.after, {
        expectedRevision: change.revision,
        actor,
        reviewed,
      });
      return { scheduleId: change.scheduleId, action: change.action, auditId: result.auditId };
    });
    if (ownTransaction) automation.db.exec('COMMIT');
    return applied;
  } catch (error) {
    if (ownTransaction) automation.db.exec('ROLLBACK');
    throw error;
  }
}
export function changeView(row: ChangeRow): ChangeCard {
  const changes = (JSON.parse(row.changes) as StoredChange[]).map((change) => ({
    ...change,
    description: {
      before: change.before && describeSpec(change.before.spec),
      after: change.after && describeSpec(change.after.spec),
    },
  }));
  return {
    id: row.id,
    chatId: row.chatId,
    botId: row.botId,
    account: row.account,
    note: row.note,
    status: row.status,
    created: row.created,
    decided: row.decided,
    changes,
  };
}
export function changeProposals(
  automation: ScheduleChangeHost,
  chatId: string | null | undefined,
  { pending = false }: { pending?: boolean } = {},
): ChangeCard[] {
  const where = [chatId ? 'chatId=?' : '', pending ? "status='pending'" : '']
    .filter(Boolean)
    .join(' AND ');
  return (
    automation.db
      .prepare(
        `SELECT * FROM schedule_changes ${where ? `WHERE ${where}` : ''} ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50`,
      )
      .all(...(chatId ? [chatId] : [])) as ChangeRow[]
  ).map((row) => automation.changeView(row));
}
export function proposeChanges(
  automation: ScheduleChangeHost,
  {
    chatId,
    requestKey,
    account,
    changes,
    note = null,
  }: {
    chatId: string;
    requestKey: string;
    account: string;
    changes: unknown;
    note?: string | null;
  },
): ChangeCard {
  automation.store.chat(chatId);
  required(requestKey, 'Request key', 300);
  if (typeof account !== 'string' || !account)
    throw new Error('Name the account these schedules run as.');
  const prepared = automation.prepareChanges(changes);
  const stored = prepared.map(({ chatId: _chat, botId: _bot, ...change }) => change);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([chatId, account, stored, note]))
    .digest('hex');
  const prior = automation.db
    .prepare('SELECT * FROM schedule_changes WHERE requestKey=?')
    .get(requestKey) as ChangeRow | undefined;
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      throw new Error('These changes differ from the ones already proposed for this request.');
    return automation.changeView(prior);
  }
  if (
    (
      automation.db
        .prepare("SELECT COUNT(*) AS n FROM schedule_changes WHERE chatId=? AND status='pending'")
        .get(chatId) as { n: number }
    ).n >= 10
  )
    throw new Error('Answer the pending schedule changes in this chat first.');
  const id = randomUUID();
  automation.db
    .prepare(
      'INSERT INTO schedule_changes(id,chatId,requestKey,fingerprint,botId,account,changes,note,created) VALUES (?,?,?,?,?,?,?,?,?)',
    )
    .run(
      id,
      chatId,
      requestKey,
      fingerprint,
      prepared[0].botId,
      account,
      JSON.stringify(stored),
      note === null ? null : required(note, 'Note', 1000),
      automation.now(),
    );
  return automation.changeView(
    automation.db.prepare('SELECT * FROM schedule_changes WHERE id=?').get(id) as ChangeRow,
  );
}
export function decideChanges(
  automation: ScheduleChangeHost,
  { id, approved, account }: { id: string; approved: boolean; account: string },
): ChangeCard {
  if (typeof approved !== 'boolean') throw new Error('Approval must be true or false.');
  const row = automation.db.prepare('SELECT * FROM schedule_changes WHERE id=?').get(id) as
    | ChangeRow
    | undefined;
  if (!row) throw new Error('Proposed schedule changes not found.');
  if (row.account !== account)
    throw Object.assign(
      new Error('Only the person these schedules run as can decide automation.'),
      { status: 403 },
    );
  const answer = answerChange(row.status, approved);
  if (answer.disposition === 'replayed') return automation.changeView(row);
  if (answer.disposition === 'refused') {
    throw Object.assign(
      new Error(
        answer.reason === 'stale'
          ? 'A schedule changed after this was proposed, so it can’t be applied. Ask again.'
          : 'These changes were already answered.',
      ),
      { status: 409 },
    );
  }
  if (!approved) {
    automation.settleChange(id, answer.status);
    return automation.changeView(
      automation.db.prepare('SELECT * FROM schedule_changes WHERE id=?').get(id) as ChangeRow,
    );
  }
  const prepared = (JSON.parse(row.changes) as StoredChange[]).map((change) => ({ ...change }));
  automation.db.exec('BEGIN IMMEDIATE');
  try {
    automation.applyChanges(prepared, { actor: 'human', reviewed: true });
    if (!automation.settleChange(id, answer.status))
      throw new Error('Proposed schedule changes not found.');
    automation.db.exec('COMMIT');
  } catch (error) {
    automation.db.exec('ROLLBACK');
    if (settleChangeApply(error) === 'stale') automation.settleChange(id, 'stale');
    throw error;
  }
  return automation.changeView(
    automation.db.prepare('SELECT * FROM schedule_changes WHERE id=?').get(id) as ChangeRow,
  );
}
export function settleChange(
  automation: ScheduleChangeHost,
  id: string,
  status: ChangeStatus,
): boolean {
  if (
    !Object.values(changeTransitions.pending).includes(status as 'applied' | 'denied') &&
    status !== 'stale'
  )
    throw new Error(`Unknown change status: ${status}.`);
  return (
    automation.db
      .prepare("UPDATE schedule_changes SET status=?,decided=? WHERE id=? AND status='pending'")
      .run(status, automation.now(), id).changes === 1
  );
}
