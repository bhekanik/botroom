import type { WorkItemRow, WorkMeta } from './work-item-records.ts';

export const SUPERSEDED_NOTE =
  'This work item changed after this run began, so the newer version stands and this outcome did not change it. Read it again before you act on it.';

export function supersededByEdit(row: WorkItemRow | null, meta: WorkMeta): boolean {
  if (!row || meta.runStartedAt === undefined) return false;
  if (row.editedAt != null && row.editedAt > meta.runStartedAt) return true;
  return !!row.lastRunId && row.lastRunId !== meta.runId && row.updated > meta.runStartedAt;
}
