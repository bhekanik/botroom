import { IN_PROGRESS_HERE_SQL, WORK_LIMITS } from './work-item-records.ts';
import type { WorkItem, WorkItemRow, WorkMeta, WorkScope } from './work-item-records.ts';
import type { openFields } from './work-item-inputs.ts';
import type { WorkItems } from './work-items.ts';

export type ResumeRun = { id: string; room: boolean; eligible?: (item: WorkItem) => boolean };
export type Resumed =
  | { action: 'nudge'; item: WorkItem }
  | { action: 'wake'; item: WorkItem }
  | { action: 'blocked'; item: WorkItem };
type Owner = Pick<
  WorkItems,
  'db' | 'now' | 'once' | 'lifecycle' | 'present' | 'scope' | 'block' | 'row'
>;

export function blockValues(
  item: WorkItem,
  at: number,
  why: string,
  decision: { status: string; nextActionAt: number | null; revision: number },
) {
  return [
    decision.status,
    why.slice(0, WORK_LIMITS.waitingOn),
    decision.nextActionAt,
    decision.revision,
    at,
    item.id,
    item.botId,
    item.account,
    item.revision,
    item.status,
  ] as const;
}

export function openInsertValues(
  id: string,
  chatId: string,
  scope: WorkScope,
  item: ReturnType<typeof openFields>,
  meta: WorkMeta,
  at: number,
  next: { status: string; nextActionAt: number | null; revision: number },
) {
  return [
    id,
    scope.botId,
    scope.account,
    chatId,
    item.title,
    item.kind,
    next.status,
    item.doneWhen,
    item.nextAction,
    next.nextActionAt,
    item.waitingOn,
    item.authority,
    item.priority,
    null,
    item.dedupeKey,
    next.revision,
    meta.source ?? 'bot',
    at,
    at,
    null,
    meta.runId ?? null,
    null,
  ] as const;
}

export function reopenValues(
  existing: WorkItemRow,
  scope: WorkScope,
  item: ReturnType<typeof openFields>,
  meta: WorkMeta,
  at: number,
  decision: { status: string; nextActionAt: number | null; revision: number },
) {
  return [
    item.title,
    item.kind,
    decision.status,
    item.doneWhen,
    item.nextAction,
    decision.nextActionAt,
    item.waitingOn,
    item.authority,
    item.priority,
    null,
    decision.revision,
    at,
    meta.runId ?? existing.lastRunId,
    existing.id,
    scope.botId,
    scope.account,
    existing.revision,
    existing.status,
  ] as const;
}

function unchangedNudges(work: Owner, item: WorkItem): number {
  const recent = work.db
    .prepare(
      'SELECT revision FROM work_item_nudges WHERE workItemId=? ORDER BY created DESC,rowid DESC LIMIT 3',
    )
    .all(item.id) as { revision: number }[];
  const changed = recent.findIndex((row) => row.revision !== item.revision);
  return changed < 0 ? recent.length : changed;
}

export function nudgeTarget(work: Pick<Owner, 'db' | 'present'>, runId: string): WorkItem | null {
  const row = work.db
    .prepare(
      'SELECT i.* FROM work_item_nudges n JOIN work_items i ON i.id=n.workItemId WHERE n.runId=?',
    )
    .get(runId) as WorkItemRow | undefined;
  return row ? work.present(row) : null;
}

export function resumeInProgress(
  work: Owner,
  chatId: string,
  account: string,
  run: ResumeRun,
): Resumed | null {
  const scope = work.scope(chatId, account);
  if (!scope) return null;
  return work.once(null, null, () => {
    const at = work.now();
    const hasMandates = !!work.db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='work_mandates'")
      .get();
    const mandateFor = (id: string) =>
      hasMandates
        ? work.db.prepare('SELECT endedAt FROM work_mandates WHERE workItemId=?').get(id)
        : undefined;
    const rows = work.db
      .prepare(
        `SELECT id FROM work_items WHERE botId=? AND account=? AND ${IN_PROGRESS_HERE_SQL}
        AND COALESCE(lastRunId,'')<>? ORDER BY updated DESC,rowid DESC`,
      )
      .all(scope.botId, scope.account, chatId, at, run.id);
    let row: WorkItemRow | undefined;
    for (const candidate of rows) {
      const item = work.row(String(candidate.id), scope);
      const mandate = mandateFor(item.id);
      if (mandate && mandate.endedAt !== null) continue;
      if (run.eligible && !run.eligible(work.present(item))) continue;
      row = item;
      break;
    }
    if (!row) return null;
    const item = work.present(row);
    const seen = work.db
      .prepare('SELECT 1 FROM work_item_nudges WHERE workItemId=? AND runId=?')
      .get(item.id, run.id);
    if (seen) return null;
    const room = run.room && !mandateFor(item.id);
    const next = work.lifecycle(row, {
      type: 'nudge',
      room,
      unchangedNudges: unchangedNudges(work, item),
      now: at,
    });
    if (next.disposition === 'ignored') return null;
    if (next.status === 'blocked') {
      const why = `no_progress: nudged three times with no change (${item.nextAction ?? item.title}).`;
      return { action: 'blocked', item: work.block(item, chatId, at, why, next) };
    }
    if (room) {
      work.db
        .prepare('INSERT INTO work_item_nudges VALUES (?,?,?,?)')
        .run(item.id, run.id, item.revision, at);
      return { action: 'nudge', item };
    }
    if (next.nextActionAt !== row.nextActionAt)
      work.db
        .prepare(
          'UPDATE work_items SET nextActionAt=?,updated=? WHERE id=? AND revision=? AND status=?',
        )
        .run(next.nextActionAt, at, item.id, row.revision, row.status);
    return {
      action: 'wake',
      item: work.present(
        work.db.prepare('SELECT * FROM work_items WHERE id=?').get(item.id) as WorkItemRow,
      ),
    };
  });
}
