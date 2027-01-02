import type { DatabaseSync } from 'node:sqlite';
import { CONFIDENTIALITY } from './trust-labels.ts';
import type { Confidentiality } from './trust-types.ts';

export type StandingTaintKind = 'agenda' | 'reason' | 'labels' | 'work' | 'note' | 'routine_state';

const STANDING_KINDS: readonly StandingTaintKind[] = ['agenda', 'reason', 'labels'];

function normalizeConfidentiality(value: unknown): Confidentiality {
  return value === 'public' || value === 'private' || value === 'secret' ? value : 'private';
}

export function savedConfidentiality(value: Confidentiality): Confidentiality {
  return value === 'secret' ? 'private' : value;
}

export function maxConfidentiality(
  values: readonly (Confidentiality | null | undefined)[],
): Confidentiality | null {
  let highest = -1;
  for (const value of values) {
    if (!value) continue;
    const rank = CONFIDENTIALITY.indexOf(normalizeConfidentiality(value));
    if (rank > highest) highest = rank;
  }
  return highest >= 0 ? (CONFIDENTIALITY[highest] ?? 'private') : null;
}

export function initializeStandingTaint(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS standing_tainted(
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    markedAt INTEGER NOT NULL,
    confidentiality TEXT NOT NULL DEFAULT 'private',
    PRIMARY KEY(kind, id)
  );`);
  const cols = new Set(
    (db.prepare('PRAGMA table_info(standing_tainted)').all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
  if (!cols.has('confidentiality')) {
    db.exec(
      "ALTER TABLE standing_tainted ADD COLUMN confidentiality TEXT NOT NULL DEFAULT 'private'",
    );
  }
}

export function setStandingTaint(
  db: DatabaseSync,
  kind: StandingTaintKind,
  id: string,
  tainted: boolean,
  at: number = Date.now(),
  confidentiality: Confidentiality = 'private',
): void {
  if (!tainted) {
    db.prepare('DELETE FROM standing_tainted WHERE kind=? AND id=?').run(kind, id);
    return;
  }
  const stored = savedConfidentiality(normalizeConfidentiality(confidentiality));
  db.prepare(
    'INSERT INTO standing_tainted(kind,id,markedAt,confidentiality) VALUES (?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET markedAt=excluded.markedAt, confidentiality=excluded.confidentiality',
  ).run(kind, id, at, stored);
}

export function standingTaintConfidentiality(
  db: DatabaseSync,
  kind: StandingTaintKind,
  id: string,
): Confidentiality | null {
  const row = db
    .prepare('SELECT confidentiality FROM standing_tainted WHERE kind=? AND id=?')
    .get(kind, id) as { confidentiality?: unknown } | undefined;
  return row ? normalizeConfidentiality(row.confidentiality) : null;
}

export function standingTaintMarked(
  db: DatabaseSync,
  kind: StandingTaintKind,
  id: string,
): boolean {
  return standingTaintConfidentiality(db, kind, id) !== null;
}

export function beatStandingTaintConfidentiality(
  db: DatabaseSync,
  botId: string,
  shownWorkIds?: readonly string[],
  runId?: string,
): Confidentiality | null {
  const found: Confidentiality[] = [];
  const standing = STANDING_KINDS.map(() => '?').join(',');
  const standingRows = db
    .prepare(`SELECT confidentiality FROM standing_tainted WHERE kind IN (${standing}) AND id=?`)
    .all(...STANDING_KINDS, botId) as { confidentiality?: unknown }[];
  for (const row of standingRows) found.push(normalizeConfidentiality(row.confidentiality));
  if (runId) {
    try {
      const boundRows = db
        .prepare(
          `SELECT t.confidentiality FROM work_item_execution_runs e
           JOIN standing_tainted t ON t.kind='work' AND t.id=e.workItemId
           WHERE e.runId=?`,
        )
        .all(runId) as { confidentiality?: unknown }[];
      for (const row of boundRows) found.push(normalizeConfidentiality(row.confidentiality));
    } catch (error) {
      if (!/no such table/i.test(String(error))) found.push('private');
    }
  }
  if (shownWorkIds !== undefined) {
    for (const id of shownWorkIds) {
      const level = standingTaintConfidentiality(db, 'work', id);
      if (level) found.push(level);
    }
  } else {
    const workRows = db
      .prepare(
        `SELECT t.confidentiality FROM standing_tainted t
         JOIN work_items w ON w.id=t.id
         WHERE t.kind='work' AND w.botId=? AND w.status IN ('open','waiting','blocked')`,
      )
      .all(botId) as { confidentiality?: unknown }[];
    for (const row of workRows) found.push(normalizeConfidentiality(row.confidentiality));
  }
  return maxConfidentiality(found);
}

export function beatStandingTextTainted(
  db: DatabaseSync,
  botId: string,
  shownWorkIds?: readonly string[],
  runId?: string,
): boolean {
  return beatStandingTaintConfidentiality(db, botId, shownWorkIds, runId) !== null;
}

export function beatStartsTaintConfidentiality(
  db: DatabaseSync,
  botId: string,
  recalledNoteIds: readonly string[],
  shownWorkIds?: readonly string[],
  runId?: string,
): Confidentiality | null {
  return maxConfidentiality([
    beatStandingTaintConfidentiality(db, botId, shownWorkIds, runId),
    ...recalledNoteIds.map((id) => standingTaintConfidentiality(db, 'note', id)),
  ]);
}

export function beatStartsTainted(
  db: DatabaseSync,
  botId: string,
  recalledNoteIds: readonly string[],
  shownWorkIds?: readonly string[],
  runId?: string,
): boolean {
  return beatStartsTaintConfidentiality(db, botId, recalledNoteIds, shownWorkIds, runId) !== null;
}
