import type { DatabaseSync } from 'node:sqlite';

export type StandingTaintKind = 'agenda' | 'reason' | 'labels' | 'work' | 'note';

const STANDING_KINDS: readonly StandingTaintKind[] = ['agenda', 'reason', 'labels'];

export function initializeStandingTaint(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS standing_tainted(
    kind TEXT NOT NULL, id TEXT NOT NULL, markedAt INTEGER NOT NULL, PRIMARY KEY(kind, id)
  );`);
}

export function setStandingTaint(
  db: DatabaseSync,
  kind: StandingTaintKind,
  id: string,
  tainted: boolean,
  at: number = Date.now(),
): void {
  if (!tainted) {
    db.prepare('DELETE FROM standing_tainted WHERE kind=? AND id=?').run(kind, id);
    return;
  }
  db.prepare(
    'INSERT INTO standing_tainted(kind,id,markedAt) VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET markedAt=excluded.markedAt',
  ).run(kind, id, at);
}

export function standingTaintMarked(
  db: DatabaseSync,
  kind: StandingTaintKind,
  id: string,
): boolean {
  return !!db.prepare('SELECT 1 FROM standing_tainted WHERE kind=? AND id=?').get(kind, id);
}

export function beatStandingTextTainted(
  db: DatabaseSync,
  botId: string,
  shownWorkIds?: readonly string[],
  runId?: string,
): boolean {
  const standing = STANDING_KINDS.map(() => '?').join(',');
  const hasStanding = !!db
    .prepare(`SELECT 1 FROM standing_tainted WHERE kind IN (${standing}) AND id=?`)
    .get(...STANDING_KINDS, botId);
  if (hasStanding) return true;
  if (runId) {
    try {
      const bound = !!db
        .prepare(
          `SELECT 1 FROM work_item_execution_runs e
           JOIN standing_tainted t ON t.kind='work' AND t.id=e.workItemId
           WHERE e.runId=? LIMIT 1`,
        )
        .get(runId);
      if (bound) return true;
    } catch {}
  }
  if (shownWorkIds !== undefined) {
    return shownWorkIds.some((id) => standingTaintMarked(db, 'work', id));
  }
  return !!db
    .prepare(
      `SELECT 1 FROM standing_tainted t
       JOIN work_items w ON w.id=t.id
       WHERE t.kind='work' AND w.botId=? AND w.status IN ('open','waiting','blocked')`,
    )
    .get(botId);
}

export function beatStartsTainted(
  db: DatabaseSync,
  botId: string,
  recalledNoteIds: readonly string[],
  shownWorkIds?: readonly string[],
  runId?: string,
): boolean {
  return (
    beatStandingTextTainted(db, botId, shownWorkIds, runId) ||
    recalledNoteIds.some((id) => standingTaintMarked(db, 'note', id))
  );
}
