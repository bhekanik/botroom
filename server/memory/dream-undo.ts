import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { sha } from './dream-encoding.ts';
import type { BeforeRow, RollbackRow, StoredDreamJob } from './dream-records.ts';
import type { Dream } from './dream.ts';

export const DAY = 86_400_000;
export const DREAM_UNDO_DAYS = 30,
  DREAM_CONFLICT_DAYS = 7;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function undoRefused(message: string, apiCode: string) {
  return Object.assign(new Error(message), { status: 409, apiCode });
}
export const DREAM_UNDO_CHANGED = 'The notes from that night have changed since. Not undone.';

export function latestRollback(dream: Dream, botId: string): RollbackRow | undefined {
  return dream.db
    .prepare(
      'SELECT * FROM dream_rollbacks WHERE botId=? ORDER BY createdAt DESC,rowid DESC LIMIT 1',
    )
    .get(botId) as RollbackRow | undefined;
}
export function prune(dream: Dream): void {
  const now = dream.now();
  let names;
  try {
    names = readdirSync(dream.directory);
  } catch {
    return;
  }
  for (const name of names) {
    if (!UUID.test(name)) continue;
    const job = dream.db.prepare('SELECT status,created FROM dream_jobs WHERE id=?').get(name) as
      | Pick<StoredDreamJob, 'status' | 'created'>
      | undefined;
    const rollback = dream.db
      .prepare('SELECT undoneAt,expiresAt FROM dream_rollbacks WHERE jobId=?')
      .get(name) as Pick<RollbackRow, 'undoneAt' | 'expiresAt'> | undefined;
    const keep =
      job &&
      (rollback
        ? rollback.undoneAt === null && rollback.expiresAt > now
        : ['running', 'recovery_waiting', 'interrupted', 'partial'].includes(job.status) ||
          (job.status === 'conflicted' && job.created + DREAM_CONFLICT_DAYS * DAY > now));
    if (!keep) rmSync(join(dream.directory, name), { recursive: true, force: true });
  }
  dream.lastPrune = now;
}
export function undo(dream: Dream, id: string) {
  const job = dream.job(id);
  if (!job) throw Object.assign(new Error('Dream not found.'), { status: 404 });
  const rollback = dream.db.prepare('SELECT * FROM dream_rollbacks WHERE jobId=?').get(id) as
    | RollbackRow
    | undefined;
  if (!rollback)
    throw undoRefused(
      'That dream changed no notes, so there is nothing to undo.',
      'nothing_to_undo',
    );
  const receipts = dream.db
    .prepare('SELECT noteId,revision,hash FROM dream_receipts WHERE jobId=? ORDER BY rowid')
    .all(id) as { noteId: string; revision: number; hash: string }[];
  const manifest = (): BeforeRow[] | null => {
    try {
      return JSON.parse(
        readFileSync(join(dream.paths(id).before, 'manifest.json'), 'utf8'),
      ) as BeforeRow[];
    } catch {
      return null;
    }
  };
  const restored = receipts.filter((r) => r.revision > 1).length,
    removed = receipts.length - restored;
  if (rollback.undoneAt !== null)
    return { jobId: id, restored, removed, undoneAt: rollback.undoneAt };
  if (job.status !== 'completed')
    throw undoRefused('Only a dream that finished can be undone. Not undone.', 'not_finished');
  if (dream.latestRollback(job.botId)?.jobId !== id)
    throw undoRefused('Only the latest dream can be undone. Not undone.', 'not_latest');
  const rows = manifest();
  if (rollback.expiresAt <= dream.now() || !rows)
    throw undoRefused('That dream is too old to undo. Not undone.', 'expired');
  const plan = rows.map((row) => {
    const receipt = receipts.find((r) => r.noteId === row.id),
      file = dream.knowledge.file(row.id);
    const restored = file === null ? row.before === null : sha(file) === row.before;
    if (restored) return { row, restore: false };
    if (!receipt || file === null || sha(file) !== receipt.hash)
      throw undoRefused(DREAM_UNDO_CHANGED, 'changed_since');
    return {
      row,
      restore: true,
      preimage:
        row.before === null
          ? null
          : readFileSync(join(dream.paths(id).before, `${row.id}.md`), 'utf8'),
    };
  });
  for (const { row, preimage } of plan)
    if (preimage !== undefined && preimage !== null && sha(preimage) !== row.before)
      throw undoRefused("That dream's saved copy is damaged. Not undone.", 'damaged');
  let changed = false;
  try {
    for (const { row, restore, preimage } of plan) {
      if (!restore) continue;
      if (preimage === null) dream.knowledge.removeNote(row.id);
      else dream.knowledge.publishMarkdown(preimage as string, { rebuild: false });
      changed = true;
    }
  } finally {
    if (changed) dream.knowledge.rebuild();
  }
  const undoneAt = dream.now();
  dream.db.exec('BEGIN IMMEDIATE');
  try {
    const audit = dream.db
      .prepare('INSERT INTO activity(chatId,kind,text,created) VALUES (?,?,?,?)')
      .run(
        job.chatId,
        'dream',
        `Undid dream ${id}: restored ${restored} and removed ${removed} notes.`,
        new Date(undoneAt).toISOString(),
      );
    dream.store.journalAppend(
      job.chatId,
      'notice',
      { kind: 'dream_undone', jobId: id, restored, removed },
      { id: `dream-undo:${id}` },
    );
    dream.db
      .prepare('UPDATE dream_rollbacks SET undoneAt=?,auditId=? WHERE jobId=? AND undoneAt IS NULL')
      .run(undoneAt, Number(audit.lastInsertRowid), id);
    dream.db.exec('COMMIT');
  } catch (error) {
    if (dream.db.isTransaction) dream.db.exec('ROLLBACK');
    throw error;
  }
  dream.prune();
  return { jobId: id, restored, removed, undoneAt };
}
