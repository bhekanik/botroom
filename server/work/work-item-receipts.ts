import type { DatabaseSync } from 'node:sqlite';
import type { ActionRow, RunOutcomeRow } from './work-item-records.ts';
import type { TaskKey } from './units.ts';

export function recordOutcome(db: DatabaseSync, row: RunOutcomeRow): void {
  db.prepare(`INSERT INTO run_outcomes(runId,chatId,botId,account,outcome,reason,nextAction,waitingOn,wakeAt,evidence,workItemId,created)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(runId) DO UPDATE SET outcome=excluded.outcome,reason=excluded.reason,nextAction=excluded.nextAction,
    waitingOn=excluded.waitingOn,wakeAt=excluded.wakeAt,evidence=excluded.evidence,workItemId=excluded.workItemId,created=excluded.created`).run(
    row.runId,
    row.chatId,
    row.botId,
    row.account,
    row.outcome,
    row.reason,
    row.nextAction,
    row.waitingOn,
    row.wakeAt,
    row.evidence,
    row.workItemId,
    row.created,
  );
}

export function once<Result>(
  db: DatabaseSync,
  taskId: TaskKey | null | undefined,
  fingerprint: string | null,
  change: () => Result,
): Result {
  const own = !db.isTransaction;
  db.exec(own ? 'BEGIN IMMEDIATE' : 'SAVEPOINT work_item_change');
  try {
    const prior = taskId
      ? (db.prepare('SELECT * FROM work_item_actions WHERE taskId=?').get(taskId) as
          | ActionRow
          | undefined)
      : null;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('This work change was different on retry. Nothing was saved.');
      const result = JSON.parse(prior.result);
      db.exec(own ? 'COMMIT' : 'RELEASE work_item_change');
      return result;
    }
    const result = change();
    if (taskId)
      db.prepare('INSERT INTO work_item_actions VALUES (?,?,?)').run(
        taskId,
        fingerprint,
        JSON.stringify(result),
      );
    db.exec(own ? 'COMMIT' : 'RELEASE work_item_change');
    return result;
  } catch (error) {
    db.exec(own ? 'ROLLBACK' : 'ROLLBACK TO work_item_change; RELEASE work_item_change');
    throw error;
  }
}
