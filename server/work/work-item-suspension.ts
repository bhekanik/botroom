import type { DatabaseSync } from 'node:sqlite';
import type { ActiveWorkStatus, WorkItem, WorkItemRow, WorkScope } from './work-item-records.ts';
export type ControlEvent =
  | { type: 'pause'; expectedRevision: number }
  | { type: 'quiescent'; expectedRevision: number }
  | {
      type: 'resume';
      expectedRevision: number;
      status: ActiveWorkStatus;
      nextActionAt?: number | null;
    }
  | { type: 'stop' };
export type ControlInput = { id: string; expectedRevision: number; action: 'pause' | 'resume' };
export type ResumeGuard = {
  scope: string;
  stopEpoch: number;
  wakeAt?: number;
  assertResume(): void;
};
type Owner = {
  db: DatabaseSync;
  scope(chatId: string, account: string): WorkScope | null;
  row(id: string, scope: WorkScope): WorkItemRow;
  present(row: WorkItemRow): WorkItem;
  once<T>(id: string | null, fingerprint: string | null, action: () => T): T;
  control(row: WorkItemRow, event: ControlEvent): WorkItem;
};
export function forPanel(owner: Owner, chatId: string, account: string): WorkItem[] {
  const scope = owner.scope(chatId, account);
  return scope
    ? owner.db
        .prepare(
          "SELECT * FROM work_items WHERE botId=? AND account=? AND status NOT IN ('done','cancelled') ORDER BY updated DESC LIMIT 50",
        )
        .all(scope.botId, scope.account)
        .map((row) => {
          const item = owner.present(row as WorkItemRow);
          const held = owner.db
            .prepare('SELECT reason FROM work_item_suspensions WHERE workItemId=?')
            .get(item.id) as { reason: string | null } | undefined;
          return {
            ...item,
            pauseProblem:
              held?.reason === 'stopped'
                ? 'This goal was stopped. Ask for new work instead.'
                : (held?.reason ?? null),
          };
        })
    : [];
}
export function suspend(
  owner: Owner,
  chatId: string,
  account: string,
  input: ControlInput,
  guard: ResumeGuard,
  operationId: string,
) {
  const scope = owner.scope(chatId, account);
  if (!scope) throw new Error('Only the owner in a private conversation can change this work.');
  return owner.once(
    `work-control:${account}:${operationId}`,
    JSON.stringify([chatId, input]),
    () => {
      const row = owner.row(input.id, scope);
      if (input.action === 'resume') {
        const held = owner.db
          .prepare(
            'SELECT resumeStatus,scope,stopEpoch,reason FROM work_item_suspensions WHERE workItemId=?',
          )
          .get(row.id) as
          | {
              resumeStatus: ActiveWorkStatus;
              scope: string;
              stopEpoch: number;
              reason: string | null;
            }
          | undefined;
        if (held?.reason === 'stopped')
          throw new Error('This goal was stopped. Resume cannot restore its original authority.');
        if (!held || held.scope !== guard.scope || held.stopEpoch !== guard.stopEpoch)
          throw new Error(
            'The original work stopped or lost its private audience. Ask for new work instead.',
          );
        guard.assertResume();
        return {
          item: owner.control(row, {
            type: 'resume',
            expectedRevision: input.expectedRevision,
            status: held.resumeStatus,
            nextActionAt: guard.wakeAt,
          }),
        };
      }
      const item = owner.control(row, { type: 'pause', expectedRevision: input.expectedRevision });
      owner.db
        .prepare(
          `INSERT INTO work_item_suspensions(workItemId,generation,resumeStatus,scope,stopEpoch,botId) VALUES (?,?,?,?,?,?) ON CONFLICT(workItemId) DO UPDATE SET generation=generation+1,resumeStatus=excluded.resumeStatus,scope=excluded.scope,stopEpoch=excluded.stopEpoch,reason=NULL`,
        )
        .run(row.id, 1, row.status, guard.scope, guard.stopEpoch, row.botId);
      return { item };
    },
  );
}
export function quiescent(owner: Owner, id: string, expectedRevision: number): void {
  owner.once(null, null, () => {
    const row = owner.db.prepare('SELECT * FROM work_items WHERE id=?').get(id) as
      | WorkItemRow
      | undefined;
    if (row?.status === 'pausing' && row.revision === expectedRevision)
      owner.control(row, { type: 'quiescent', expectedRevision });
  });
}
export function stop(owner: Owner, id: string, account: string): void {
  owner.once(null, null, () => {
    const row = owner.db
      .prepare('SELECT * FROM work_items WHERE id=? AND account=?')
      .get(id, account) as WorkItemRow | undefined;
    if (!row || ['done', 'cancelled'].includes(row.status)) return;
    if (
      (
        owner.db.prepare('SELECT reason FROM work_item_suspensions WHERE workItemId=?').get(id) as
          | { reason: string }
          | undefined
      )?.reason === 'stopped'
    )
      return;
    owner.control(row, { type: 'stop' });
    owner.db
      .prepare(
        `INSERT INTO work_item_suspensions(workItemId,generation,resumeStatus,reason,scope,stopEpoch,botId) VALUES (?,?,?,'stopped','',0,?) ON CONFLICT(workItemId) DO UPDATE SET generation=generation+1,reason='stopped'`,
      )
      .run(id, 1, row.status, row.botId);
  });
}
export function changeDue(
  owner: Owner,
  id: string,
  event: { dueAt: number; now: number },
  decide: (
    row: WorkItemRow,
  ) => { disposition: 'ignored' } | { disposition: 'applied'; nextActionAt: number | null },
) {
  return owner.once(null, null, () => {
    const row = owner.db.prepare('SELECT * FROM work_items WHERE id=?').get(id) as
      | WorkItemRow
      | undefined;
    if (!row) return 0;
    const next = decide(row);
    if (next.disposition === 'ignored') return 0;
    return owner.db
      .prepare(
        'UPDATE work_items SET nextActionAt=?,updated=? WHERE id=? AND revision=? AND status=? AND nextActionAt=?',
      )
      .run(next.nextActionAt, event.now, id, row.revision, row.status, event.dueAt).changes;
  });
}
export function effects(
  owner: {
    onItemClosed: ((id: string) => void) | null;
    onStalled: ((item: WorkItem, chatId: string) => void) | null;
  },
  next: { effects: { type: 'item.closed' | 'item.stalled' | 'item.nudge' }[] },
  item: WorkItem,
  chatId: string,
) {
  for (const effect of next.effects) {
    if (effect.type === 'item.closed') owner.onItemClosed?.(item.id);
    else if (effect.type === 'item.stalled') owner.onStalled?.(item, chatId);
  }
}
