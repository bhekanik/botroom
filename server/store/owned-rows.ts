import type { DatabaseSync } from 'node:sqlite';
import { DELETE } from './table-classification.ts';

type NameRow = { name: string };
type IdRow = { id: string };
type Owners = { botId: string; chatIds: readonly string[] };

const OWNER_COLUMNS = {
  bot: ['botId', 'bot_id'],
  chat: ['chatId', 'chat_id'],
  run: ['runId', 'rootRunId'],
};
const PARENTS: readonly { table: string; key: string; column: string; only?: string }[] =
  Object.freeze([
    { table: 'execution_jobs', key: 'id', column: 'jobId' },
    { table: 'dream_jobs', key: 'id', column: 'jobId' },
    { table: 'doctor_cases', key: 'id', column: 'caseId' },
    { table: 'policy_cards', key: 'id', column: 'cardId' },
    { table: 'schedules', key: 'id', column: 'scheduleId' },
    { table: 'webhook_triggers', key: 'id', column: 'triggerId' },
    { table: 'attention_events', key: 'id', column: 'eventId' },
    { table: 'cloud_bindings', key: 'id', column: 'id', only: 'cloud_binding_requesters' },
    { table: 'cloud_bindings', key: 'rootId', column: 'rootId', only: 'cloud_cancelled_roots' },
  ]);

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');

export function deleteRowsOwnedThroughRuns(
  db: DatabaseSync,
  { botId, chatIds }: Owners,
): Record<string, number> {
  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as NameRow[]).map(
      (row) => row.name,
    ),
  );
  const columns = (table: string) =>
    new Set(
      (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as NameRow[]).map((row) => row.name),
    );
  const runIds = chatIds.length
    ? (
        db
          .prepare(`SELECT id FROM runs WHERE chatId IN (${marks(chatIds)})`)
          .all(...chatIds) as IdRow[]
      ).map((row) => row.id)
    : [];
  const owners = (cols: Set<string>) =>
    [
      { names: OWNER_COLUMNS.bot, ids: [botId] },
      { names: OWNER_COLUMNS.chat, ids: chatIds },
      { names: OWNER_COLUMNS.run, ids: runIds },
    ].flatMap(({ names, ids }) =>
      ids.length ? names.filter((name) => cols.has(name)).map((name) => ({ name, ids })) : [],
    );
  const children = PARENTS.filter(({ table }) => tables.has(table)).map(
    ({ table, key, column, only }) => {
      const clauses = owners(columns(table));
      const ids = clauses.length
        ? (
            db
              .prepare(
                `SELECT ${quote(key)} AS id FROM ${quote(table)} WHERE ${clauses.map(({ name, ids }) => `${quote(name)} IN (${marks(ids)})`).join(' OR ')}`,
              )
              .all(...clauses.flatMap(({ ids }) => ids)) as IdRow[]
          ).map((row) => row.id)
        : [];
      return { column, ids, only };
    },
  );
  const removed: Record<string, number> = {};
  for (const table of DELETE) {
    if (!tables.has(table) || table === 'runs') continue;
    const cols = columns(table);
    const clauses = [
      ...OWNER_COLUMNS.run
        .filter((name) => cols.has(name) && runIds.length)
        .map((name) => ({ name, ids: runIds })),
      ...children
        .filter(
          ({ column, ids, only }) => ids.length && cols.has(column) && (!only || only === table),
        )
        .map(({ column, ids }) => ({ name: column, ids })),
    ];
    for (const { name, ids } of clauses) {
      const { changes } = db
        .prepare(`DELETE FROM ${quote(table)} WHERE ${quote(name)} IN (${marks(ids)})`)
        .run(...ids);
      if (changes) removed[table] = (removed[table] ?? 0) + Number(changes);
    }
  }
  return removed;
}
