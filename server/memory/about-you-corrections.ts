import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export const EARLIER_WORDINGS_KEPT = 100;

export type Earlier = { text: string; changedAt: number };
type EarlierRow = Earlier & { entryId: string };

export const normalized = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
export const digest = (salt: string, text: string) =>
  createHash('sha256')
    .update(`${salt}\0${normalized(text)}`)
    .digest('hex');

export function createCorrectionTables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS about_you_history(entryId TEXT NOT NULL, account TEXT NOT NULL, revision INTEGER NOT NULL, text TEXT NOT NULL, category TEXT NOT NULL, changedAt INTEGER NOT NULL, PRIMARY KEY(entryId, revision));
    CREATE TABLE IF NOT EXISTS about_you_blocked(account TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS about_you_blocked_account ON about_you_blocked(account);`);
  const columns = new Set(
    (db.prepare('PRAGMA table_info(about_you)').all() as { name: string }[]).map((c) => c.name),
  );
  if (!columns.has('quote')) db.exec('ALTER TABLE about_you ADD COLUMN quote TEXT');
  if (!columns.has('forgottenAt')) db.exec('ALTER TABLE about_you ADD COLUMN forgottenAt INTEGER');
  if (!columns.has('noteId')) db.exec('ALTER TABLE about_you ADD COLUMN noteId TEXT');
  if (!columns.has('noteRevision'))
    db.exec('ALTER TABLE about_you ADD COLUMN noteRevision INTEGER');
}

export function forgottenFromNote(
  db: DatabaseSync,
  account: string,
  note: { id: string; revision: number } | null,
): boolean {
  return (
    note !== null &&
    db
      .prepare(
        'SELECT 1 FROM about_you WHERE account=? AND noteId=? AND noteRevision=? AND removedAt IS NOT NULL LIMIT 1',
      )
      .get(account, note.id, note.revision) !== undefined
  );
}

export function saveEarlier(
  db: DatabaseSync,
  entry: { id: string; account: string; revision: number; text: string; category: string },
  at: number,
) {
  db.prepare('INSERT OR REPLACE INTO about_you_history VALUES (?,?,?,?,?,?)').run(
    entry.id,
    entry.account,
    entry.revision,
    entry.text,
    entry.category,
    at,
  );
  db.prepare(
    `DELETE FROM about_you_history WHERE entryId=? AND revision NOT IN
       (SELECT revision FROM about_you_history WHERE entryId=? ORDER BY revision DESC LIMIT ?)`,
  ).run(entry.id, entry.id, EARLIER_WORDINGS_KEPT);
}

export function earlierByEntry(db: DatabaseSync, account: string): Map<string, Earlier[]> {
  const rows = db
    .prepare(
      'SELECT entryId, text, changedAt FROM about_you_history WHERE account=? ORDER BY revision DESC',
    )
    .all(account) as EarlierRow[];
  const byEntry = new Map<string, Earlier[]>();
  for (const { entryId, text, changedAt } of rows)
    byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), { text, changedAt }]);
  return byEntry;
}

export function earlierOf(db: DatabaseSync, entryId: string): Earlier[] {
  return db
    .prepare('SELECT text, changedAt FROM about_you_history WHERE entryId=? ORDER BY revision DESC')
    .all(entryId) as Earlier[];
}

export function wasRemovedOrReplaced(db: DatabaseSync, account: string, text: string): boolean {
  const blocked = db
    .prepare('SELECT salt, hash FROM about_you_blocked WHERE account=?')
    .all(account) as { salt: string; hash: string }[];
  if (blocked.some((row) => digest(row.salt, text) === row.hash)) return true;
  const kept = db
    .prepare(
      `SELECT text FROM about_you_history WHERE account=?
       UNION ALL SELECT text FROM about_you WHERE account=? AND removedAt IS NOT NULL`,
    )
    .all(account, account) as { text: string }[];
  return kept.some((row) => normalized(row.text) === normalized(text));
}

export function blockWording(db: DatabaseSync, account: string, text: string, at: number) {
  const salt = randomBytes(16).toString('hex');
  db.prepare('INSERT INTO about_you_blocked VALUES (?,?,?,?)').run(
    account,
    salt,
    digest(salt, text),
    at,
  );
}

export function forgetEntry(
  db: DatabaseSync,
  entry: { id: string; account: string; text: string },
  at: number,
) {
  const wordings = [
    entry.text,
    ...(
      db.prepare('SELECT text FROM about_you_history WHERE entryId=?').all(entry.id) as {
        text: string;
      }[]
    ).map((row) => row.text),
  ];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const wording of new Set(wordings.map(normalized)))
      blockWording(db, entry.account, wording, at);
    db.prepare('DELETE FROM about_you_history WHERE entryId=?').run(entry.id);
    db.prepare('DELETE FROM about_you_actions WHERE account=? AND instr(result, ?) > 0').run(
      entry.account,
      entry.id,
    );
    db.prepare(
      "UPDATE about_you SET text='', category='other', pinned=0, quote=NULL, removedAt=COALESCE(removedAt, ?), forgottenAt=?, revision=revision+1 WHERE id=?",
    ).run(at, at, entry.id);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
