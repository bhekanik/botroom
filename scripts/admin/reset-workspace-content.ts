#!/usr/bin/env node
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync, lstatSync, unlinkSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acquireCoordinatorLock,
  KEEP,
  PARTIAL,
  DELETE,
  dataTables,
} from '../../server/store/index.ts';
import type { CoordinatorLock } from '../../server/store/index.ts';

type PartialRule = { where: string; why: string };
type FileList = { remove: string[]; unexpected: string[] };
type TablePlan = {
  table: string;
  action: 'keep' | 'partial' | 'delete';
  total: number;
  remove: number;
  keep: number;
  why?: string;
};
type Plan = ReturnType<typeof plan>;

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const PI_FILES = ['pi.sqlite', 'pi.sqlite-wal', 'pi.sqlite-shm'];

function classify(db: DatabaseSync) {
  const tables = dataTables(db);
  const unknown = tables.filter(
    (name) =>
      !(name in KEEP) && !(name in PARTIAL) && !(DELETE as readonly string[]).includes(name),
  );
  if (unknown.length)
    throw new Error(
      `Unclassified tables: ${unknown.join(', ')}. Classify them in server/store/table-classification.ts before clearing.`,
    );
  return tables;
}

function count(db: DatabaseSync, table: string, where?: string) {
  return (
    db
      .prepare(`SELECT COUNT(*) AS n FROM ${quote(table)}${where ? ` WHERE ${where}` : ''}`)
      .get() as { n: number }
  ).n;
}

function contentFiles(directory: string) {
  const knowledgeDir = join(directory, 'knowledge'),
    attachmentDir = join(directory, 'attachments'),
    pagesDir = join(directory, 'pages'),
    dreamDir = join(directory, 'dream');
  const list = (dir: string, accept: (name: string) => boolean): FileList => {
    if (!existsSync(dir)) return { remove: [], unexpected: [] };
    const remove: string[] = [],
      unexpected: string[] = [];
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (!lstatSync(path).isFile() || !accept(name)) unexpected.push(path);
      else remove.push(path);
    }
    return { remove, unexpected };
  };
  const knowledge = list(
    knowledgeDir,
    (name) =>
      (name.endsWith('.md') && UUID.test(name.slice(0, -3))) ||
      /^[a-f0-9-]{36}\.[a-f0-9-]{36}\.pending$/.test(name),
  );
  const attachments = list(attachmentDir, (name) => UUID.test(name));
  const pages: FileList = { remove: [], unexpected: [] };
  if (existsSync(pagesDir)) {
    for (const name of readdirSync(pagesDir)) {
      const path = join(pagesDir, name);
      if (/^[a-f0-9]{32}$/.test(name) && lstatSync(path).isDirectory()) pages.remove.push(path);
      else pages.unexpected.push(path);
    }
  }
  const dream: FileList = { remove: [], unexpected: [] };
  if (existsSync(dreamDir)) {
    for (const name of readdirSync(dreamDir)) {
      const path = join(dreamDir, name);
      if (UUID.test(name) && lstatSync(path).isDirectory()) dream.remove.push(path);
      else dream.unexpected.push(path);
    }
  }
  const pi = PI_FILES.map((name) => join(directory, name)).filter((path) => existsSync(path));
  return { knowledge, attachments, pages, dream, pi };
}

function piCounts(directory: string) {
  const path = join(directory, 'pi.sqlite');
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const out: Record<string, number | 'absent'> = {};
    for (const table of ['conversations', 'entries', 'submissions', 'tasks', 'documents']) {
      try {
        out[table] = count(db, table);
      } catch {
        out[table] = 'absent';
      }
    }
    return out;
  } finally {
    db.close();
  }
}

export function plan(directory: string) {
  const appPath = join(directory, 'app.sqlite');
  if (!existsSync(appPath)) throw new Error(`No app.sqlite in ${directory}.`);
  const db = new DatabaseSync(appPath, { readOnly: true });
  try {
    const tables = classify(db).map((name): TablePlan => {
      if (name in KEEP) {
        const total = count(db, name);
        return {
          table: name,
          action: 'keep',
          total,
          remove: 0,
          keep: total,
          why: (KEEP as Readonly<Record<string, string>>)[name],
        };
      }
      if (name in PARTIAL) {
        const total = count(db, name),
          remove = count(db, name, (PARTIAL as Partial<Record<string, PartialRule>>)[name]!.where);
        return {
          table: name,
          action: 'partial',
          total,
          remove,
          keep: total - remove,
          why: (PARTIAL as Partial<Record<string, PartialRule>>)[name]!.why,
        };
      }
      const total = count(db, name);
      return { table: name, action: 'delete', total, remove: total, keep: 0 };
    });
    const files = contentFiles(directory);
    const unexpected = [
      ...files.knowledge.unexpected,
      ...files.attachments.unexpected,
      ...files.pages.unexpected,
      ...files.dream.unexpected,
    ];
    return {
      directory,
      tables,
      files: {
        knowledge: files.knowledge.remove.length,
        attachments: files.attachments.remove.length,
        pages: files.pages.remove.length,
        dream: files.dream.remove.length,
        pi: files.pi.map((path) => path.slice(directory.length + 1)),
        unexpected,
      },
      pi: piCounts(directory),
      access: existsSync(join(directory, 'access.sqlite')) ? 'kept' : 'absent',
    };
  } finally {
    db.close();
  }
}

async function lock(directory: string) {
  let held: CoordinatorLock;
  try {
    held = await acquireCoordinatorLock(join(directory, 'coordinator.lock'));
  } catch (error) {
    throw new Error(
      `${(error as Error).message} Stop botroom.service and confirm no coordinator owns ${directory} first.`,
    );
  }
  return () => held.release();
}

export async function clear(directory: string) {
  const before = plan(directory);
  if (before.files.unexpected.length)
    throw new Error(
      `Unexpected files; inspect before clearing: ${before.files.unexpected.join(', ')}`,
    );
  const release = await lock(directory);
  try {
    if (before.tables.some((t) => t.table === 'policy_rules' && t.remove > 0))
      await revokeBotRules(directory);
    return await finish(directory, before);
  } finally {
    await release();
  }
}

async function revokeBotRules(directory: string) {
  const [{ Store }, { Policy }] = await Promise.all([
    import('../../server/store/index.ts'),
    import('../../server/policy/index.ts'),
  ]);
  const store = new Store(join(directory, 'app.sqlite'));
  try {
    const policy = new Policy(store);
    for (const row of store.db
      .prepare(`SELECT id FROM policy_rules WHERE ${PARTIAL.policy_rules.where}`)
      .all() as { id: string }[])
      policy.revoke({ id: row.id, expectedRevision: policy.revision }, 'human');
  } finally {
    store.close();
  }
}

async function finish(directory: string, before: Plan) {
  const db = new DatabaseSync(join(directory, 'app.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000');
    classify(db);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of DELETE)
        if (before.tables.some((t) => t.table === table)) db.exec(`DELETE FROM ${quote(table)}`);
      for (const [table, { where }] of Object.entries(PARTIAL))
        if (before.tables.some((t) => t.table === table))
          db.exec(`DELETE FROM ${quote(table)} WHERE ${where}`);
      const left = [
        ...DELETE.filter((t) => before.tables.some((b) => b.table === t)).map((t) => [
          t,
          count(db, t),
        ]),
        ...Object.entries(PARTIAL)
          .filter(([t]) => before.tables.some((b) => b.table === t))
          .map(([t, { where }]) => [t, count(db, t, where)]),
      ].filter(([, n]) => n);
      if (left.length)
        throw new Error(
          `Rows remain after delete: ${left.map(([t, n]) => `${t}=${n}`).join(', ')}`,
        );
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  const files = contentFiles(directory);
  for (const path of [...files.knowledge.remove, ...files.attachments.remove, ...files.pi])
    unlinkSync(path);
  for (const path of [...files.pages.remove, ...files.dream.remove])
    rmSync(path, { recursive: true, force: true });
  return { before, after: plan(directory) };
}

function format(result: Plan, heading: string) {
  const lines = [
    heading,
    `Data directory: ${result.directory}`,
    '',
    'table | action | total | remove | keep',
  ];
  for (const t of result.tables)
    lines.push(`${t.table} | ${t.action} | ${t.total} | ${t.remove} | ${t.keep}`);
  const removeRows = result.tables.reduce((n, t) => n + t.remove, 0),
    keepRows = result.tables.reduce((n, t) => n + t.keep, 0);
  lines.push('', `Rows: remove ${removeRows}, keep ${keepRows}.`);
  lines.push(
    `Files: knowledge notes ${result.files.knowledge}, attachments ${result.files.attachments}, pages ${result.files.pages}, dream copies ${result.files.dream}, Pi database files ${result.files.pi.length ? result.files.pi.join(', ') : 'none'}.`,
  );
  if (result.pi)
    lines.push(
      `Pi Durable: ${Object.entries(result.pi)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}.`,
    );
  lines.push(`access.sqlite (accounts, passkeys): ${result.access}.`);
  if (result.files.unexpected.length)
    lines.push(`Unexpected files (clear refuses): ${result.files.unexpected.join(', ')}`);
  return lines.join('\n');
}

export async function main(argv: string[]) {
  const args: { dryRun: boolean; yes: boolean; dataDir: string | null | undefined } = {
    dryRun: false,
    yes: false,
    dataDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--yes') args.yes = true;
    else if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir) throw new Error('Pass --data-dir explicitly; there is no default.');
  const directory = resolve(args.dataDir);
  if (args.dryRun) {
    console.log(format(plan(directory), 'DRY RUN: nothing was changed.'));
    return;
  }
  if (!args.yes)
    throw new Error('This deletes every bot and chat. Run with --dry-run first, then --yes.');
  const { before, after } = await clear(directory);
  console.log(format(before, 'CLEARED. Before:'));
  console.log('');
  console.log(format(after, 'After:'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`reset-workspace-content: ${error.message}`);
    process.exitCode = 1;
  });
}
