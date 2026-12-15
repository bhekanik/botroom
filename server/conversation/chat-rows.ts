import { DELETE as CONTENT_TABLES } from '../store/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';

type NameRow = { name: string };
type IdRow = { id: string };

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const CHAT_COLUMNS = ['chatId', 'chat_id'];
const RUN_COLUMNS = ['runId', 'rootRunId'];
const CHILDREN = [
  { parent: 'execution_jobs', column: 'jobId' },
  { parent: 'dream_jobs', column: 'jobId' },
  { parent: 'doctor_cases', column: 'caseId' },
  { parent: 'policy_cards', column: 'cardId' },
  { parent: 'procedure_reviews', column: 'reviewId' },
];

export function deleteChatRows(
  store: Pick<Store, 'db'>,
  rootId: string,
): { chatIds: string[]; attachmentIds: string[] } {
  const db: DatabaseSync = store.db;
  const chatIds = (db.prepare('SELECT id FROM chats WHERE rootId=?').all(rootId) as IdRow[]).map(
    (row) => row.id,
  );
  if (!chatIds.length) return { chatIds, attachmentIds: [] };
  const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');
  const runIds = (
    db.prepare(`SELECT id FROM runs WHERE chatId IN (${marks(chatIds)})`).all(...chatIds) as IdRow[]
  ).map((row) => row.id);
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as NameRow[]).map(
      (row) => row.name,
    ),
  );
  const columns = (table: string) =>
    new Set(
      (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as NameRow[]).map((row) => row.name),
    );
  const attachmentIds = tables.has('attachments')
    ? (
        db
          .prepare(`SELECT id FROM attachments WHERE chatId IN (${marks(chatIds)})`)
          .all(...chatIds) as IdRow[]
      ).map((row) => row.id)
    : [];
  const ownTransaction = !db.isTransaction;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const children = CHILDREN.filter(({ parent }) => tables.has(parent)).map(
      ({ parent, column }): { column: string; ids: string[] } => {
        const cols = columns(parent);
        const clauses = [
          ...CHAT_COLUMNS.filter((c) => cols.has(c)).map((c): [string, string[]] => [c, chatIds]),
          ...RUN_COLUMNS.filter((c) => cols.has(c)).map((c): [string, string[]] => [c, runIds]),
        ].filter(([, ids]) => ids.length);
        if (!clauses.length) return { column, ids: [] };
        const where = clauses.map(([c, ids]) => `${quote(c)} IN (${marks(ids)})`).join(' OR ');
        return {
          column,
          ids: (
            db
              .prepare(`SELECT id FROM ${quote(parent)} WHERE ${where}`)
              .all(...clauses.flatMap(([, ids]) => ids)) as IdRow[]
          ).map((row) => row.id),
        };
      },
    );
    for (const table of CONTENT_TABLES) {
      if (!tables.has(table) || table === 'chats' || table === 'runs') continue;
      const cols = columns(table);
      for (const column of CHAT_COLUMNS)
        if (cols.has(column))
          db.prepare(
            `DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${marks(chatIds)})`,
          ).run(...chatIds);
      if (runIds.length)
        for (const column of RUN_COLUMNS)
          if (cols.has(column))
            db.prepare(
              `DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${marks(runIds)})`,
            ).run(...runIds);
      for (const { column, ids } of children)
        if (ids.length && cols.has(column))
          db.prepare(`DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${marks(ids)})`).run(
            ...ids,
          );
    }
    if (runIds.length) db.prepare(`DELETE FROM runs WHERE id IN (${marks(runIds)})`).run(...runIds);
    db.prepare(`DELETE FROM chats WHERE id IN (${marks(chatIds)})`).run(...chatIds);
    if (ownTransaction) db.exec('COMMIT');
  } catch (error) {
    if (ownTransaction && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
  return { chatIds, attachmentIds };
}
