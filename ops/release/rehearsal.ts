import { DatabaseSync } from 'node:sqlite';
import { computerStateChange } from './computer-state.ts';
import type { ComputerStateChange } from './computer-state.ts';

export const DATABASES = ['app', 'pi', 'access'] as const;

export type DatabaseName = (typeof DATABASES)[number];

export interface DatabaseChange {
  newTables: string[];
  goneTables: string[];
  newColumns: Record<string, string[]>;
  goneColumns: Record<string, string[]>;
  rows: Record<string, { added: number; removed: number }>;
  newIndexes: string[];
  goneIndexes: string[];
  newTriggers: string[];
  goneTriggers: string[];
  computers?: ComputerStateChange;
}

export type RehearsalChanges = Record<
  DatabaseName,
  { start1: DatabaseChange; start2: DatabaseChange }
>;

export interface RehearsalVerdict {
  verdict: 'pass' | 'hold';
  schemaChanged: boolean;
  reasons: string[];
}

type NameRow = { name: string };
type CountRow = { k?: number; n?: number };

export const EPHEMERAL: Record<DatabaseName, Set<string>> = {
  app: new Set(['execution_jobs', 'push_sent', 'run_given_addresses', 'run_door_hosts']),
  pi: new Set(['execution_jobs']),
  access: new Set(['rateLimit', 'verification']),
};

const COMPUTERS = 'botroom_computers_state';
const USAGE = 'cost_events';
const STORED_VERSION = 'durable_schema';

const quote = (name: string) => `"${String(name).replaceAll('"', '""')}"`;

const FTS5_LAYOUT = ['_data', '_idx', '_docsize', '_config'];
function ftsLayoutTables(db: DatabaseSync, alias: string): string[] {
  const fts = (
    db
      .prepare(
        `SELECT name FROM ${alias}.sqlite_master WHERE type='table' AND sql LIKE 'CREATE VIRTUAL TABLE%USING fts5%'`,
      )
      .all() as NameRow[]
  ).map((r) => r.name);
  return fts.flatMap((name) => FTS5_LAYOUT.map((suffix) => `${name}${suffix}`));
}

function schemaOf(
  db: DatabaseSync,
  alias: string,
): { tables: string[]; columns: Record<string, string[]>; indexes: string[]; triggers: string[] } {
  const master = `${alias}.sqlite_master`;
  const tables = (
    db
      .prepare(
        `SELECT name FROM ${master} WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as NameRow[]
  ).map((r) => r.name);
  const columns = Object.fromEntries(
    tables.map((t) => [
      t,
      (db.prepare(`PRAGMA ${alias}.table_info(${quote(t)})`).all() as NameRow[]).map((r) => r.name),
    ]),
  );
  const names = (type: string) =>
    (
      db
        .prepare(
          `SELECT name FROM ${master} WHERE type=? AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        )
        .all(type) as NameRow[]
    ).map((r) => r.name);
  return { tables, columns, indexes: names('index'), triggers: names('trigger') };
}

export function diffDatabase(beforePath: string, afterPath: string): DatabaseChange {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      `ATTACH DATABASE 'file:${beforePath.replaceAll("'", "''")}?mode=ro' AS b; ATTACH DATABASE 'file:${afterPath.replaceAll("'", "''")}?mode=ro' AS a;`,
    );
  } catch (error) {
    db.close();
    throw error;
  }
  try {
    const before = schemaOf(db, 'b'),
      after = schemaOf(db, 'a');
    const layout = new Set([...ftsLayoutTables(db, 'b'), ...ftsLayoutTables(db, 'a')]);
    const change: DatabaseChange = {
      newTables: after.tables.filter((t) => !before.tables.includes(t)),
      goneTables: before.tables.filter((t) => !after.tables.includes(t)),
      newColumns: {},
      goneColumns: {},
      rows: {},
      newIndexes: after.indexes.filter((i) => !before.indexes.includes(i)),
      goneIndexes: before.indexes.filter((i) => !after.indexes.includes(i)),
      newTriggers: after.triggers.filter((t) => !before.triggers.includes(t)),
      goneTriggers: before.triggers.filter((t) => !after.triggers.includes(t)),
    };
    for (const table of before.tables.filter((t) => after.tables.includes(t))) {
      const was = before.columns[table]!,
        now = after.columns[table]!;
      const added = now.filter((c) => !was.includes(c)),
        gone = was.filter((c) => !now.includes(c));
      if (added.length) change.newColumns[table] = added;
      if (gone.length) change.goneColumns[table] = gone;
      const shared = was
        .filter((c) => now.includes(c))
        .map(quote)
        .join(',');
      if (!shared || layout.has(table)) continue;
      const numbered = (side: string) =>
        `SELECT ${shared}, row_number() OVER (PARTITION BY ${shared}) FROM ${side}.${quote(table)}`;
      const count = (from: string, to: string) =>
        Number(
          (
            db
              .prepare(`SELECT count(*) AS k FROM (${numbered(from)} EXCEPT ${numbered(to)})`)
              .get() as CountRow
          ).k,
        );
      const removed = count('b', 'a'),
        addedRows = count('a', 'b');
      if (removed || addedRows) change.rows[table] = { added: addedRows, removed };
      if (table === COMPUTERS && removed === 1 && addedRows === 1) {
        const rows = (side: string) =>
          db.prepare(`SELECT * FROM ${side}.${quote(table)}`).all() as Record<string, unknown>[];
        const [old, ...others] = rows('b'),
          [current, ...more] = rows('a');
        const { data: was, ...rest } = old ?? {},
          { data: is, ...restNow } = current ?? {};
        if (
          !others.length &&
          !more.length &&
          typeof was === 'string' &&
          typeof is === 'string' &&
          JSON.stringify(rest) === JSON.stringify(restNow)
        )
          change.computers = computerStateChange(was, is);
      }
    }
    for (const table of change.newTables)
      change.rows[table] = {
        added: Number(
          (db.prepare(`SELECT count(*) AS n FROM a.${quote(table)}`).get() as CountRow).n,
        ),
        removed: 0,
      };
    return change;
  } finally {
    db.close();
  }
}

export const schemaChanged = (change: DatabaseChange): boolean =>
  Boolean(
    change.newTables.length ||
    change.goneTables.length ||
    Object.keys(change.newColumns).length ||
    Object.keys(change.goneColumns).length ||
    change.newIndexes.length ||
    change.goneIndexes.length ||
    change.newTriggers.length ||
    change.goneTriggers.length ||
    change.rows[STORED_VERSION],
  );

function expected(
  change: DatabaseChange,
  table: string,
  delta: { added: number; removed: number },
): boolean {
  if (!change.computers || change.computers.fields.length) return false;
  if (table === COMPUTERS) return true;
  return table === USAGE && delta.removed === 0 && delta.added <= change.computers.billed;
}

const named = (change: DatabaseChange, table: string): string =>
  table === COMPUTERS && change.computers?.fields.length
    ? ` (${change.computers.fields.join(', ')})`
    : '';

export function judge(changes: RehearsalChanges): RehearsalVerdict {
  const reasons: string[] = [];
  let anySchema = false;
  for (const name of DATABASES) {
    const { start1: one, start2: two } = changes[name];
    const ephemeral = EPHEMERAL[name];
    if (schemaChanged(one)) anySchema = true;
    if (one.goneTables.length)
      reasons.push(`${name}: start 1 removed tables ${one.goneTables.join(', ')}`);
    for (const [table, columns] of Object.entries(one.goneColumns))
      reasons.push(`${name}.${table}: start 1 removed columns ${columns.join(', ')}`);
    if (one.goneIndexes.length)
      reasons.push(`${name}: start 1 removed indexes ${one.goneIndexes.join(', ')}`);
    if (one.goneTriggers.length)
      reasons.push(`${name}: start 1 removed triggers ${one.goneTriggers.join(', ')}`);
    for (const [table, delta] of Object.entries(one.rows)) {
      if (!ephemeral.has(table) && delta.removed && !expected(one, table, delta))
        reasons.push(
          `${name}.${table}: start 1 changed or deleted ${delta.removed} existing rows${named(one, table)}`,
        );
    }
    if (schemaChanged(two))
      reasons.push(`${name}: start 2 changed the schema again, so start-up is not idempotent`);
    for (const [table, delta] of Object.entries(two.rows)) {
      if (!ephemeral.has(table) && !expected(two, table, delta))
        reasons.push(
          `${name}.${table}: start 2 changed rows again (${delta.added} added, ${delta.removed} changed or deleted)${named(two, table)}`,
        );
    }
  }
  return { verdict: reasons.length ? 'hold' : 'pass', schemaChanged: anySchema, reasons };
}
