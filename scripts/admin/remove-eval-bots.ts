#!/usr/bin/env node
import { resolve, join } from 'node:path';
import { rmSync, existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { acquireCoordinatorLock } from '../../server/store/index.ts';

type Id = string | number;

const PREFIX = 'Eval Scout';
function parse(argv: string[]) {
  const args: { dataDir: string | null | undefined; apply: boolean; prefix: string } = {
    dataDir: null,
    apply: false,
    prefix: PREFIX,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else if (argv[i] === '--apply') args.apply = true;
    else if (argv[i] === '--prefix') args.prefix = String(argv[++i] ?? '');
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir) throw new Error('Pass --data-dir explicitly; there is no default.');
  if (!args.prefix) throw new Error('Pass a non-empty --prefix.');
  return args as typeof args & { dataDir: string };
}
const quote = (name: string) => `"${String(name).replaceAll('"', '""')}"`;
const placeholders = (values: unknown[]) => values.map(() => '?').join(',');
function columns(db: DatabaseSync, table: string) {
  return (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as { name: string }[]).map(
    (row) => row.name,
  );
}
function tables(db: DatabaseSync) {
  return (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  ).map((row) => row.name);
}

async function main(argv: string[]) {
  const args = parse(argv);
  const dataDir = resolve(args.dataDir);
  const db = new DatabaseSync(join(dataDir, 'app.sqlite'));
  const bots = db
    .prepare('SELECT id, name FROM bots WHERE name = ? OR name LIKE ? ORDER BY created')
    .all(args.prefix, `${args.prefix} %`) as { id: string; name: string }[];
  if (!bots.length) {
    console.log('No evaluation bots found.');
    db.close();
    return;
  }
  const botIds = bots.map((bot) => bot.id);
  const chats = (
    db.prepare(`SELECT id FROM chats WHERE botId IN (${placeholders(botIds)})`).all(...botIds) as {
      id: string;
    }[]
  ).map((row) => row.id);
  const conversationIds = [
    ...new Set(chats.map((id) => Number(String(id).split('.')[0])).filter(Number.isSafeInteger)),
  ];
  const runIds = chats.length
    ? (
        db
          .prepare(`SELECT id FROM runs WHERE chatId IN (${placeholders(chats)})`)
          .all(...chats) as { id: Id }[]
      ).map((row) => row.id)
    : [];
  console.log(`Evaluation bots: ${bots.length}`);
  for (const bot of bots) console.log(`  ${bot.name}  ${bot.id}`);
  console.log(
    `Chats: ${chats.length}; runs: ${runIds.length}; Pi conversations: ${conversationIds.length}`,
  );
  if (!args.apply) {
    console.log('Dry run. Re-run with --apply while the coordinator is stopped.');
    db.close();
    return;
  }

  let removedNotes = 0;
  const knowledgeDir = join(dataDir, 'knowledge');
  if (existsSync(knowledgeDir)) {
    for (const name of readdirSync(knowledgeDir)) {
      if (!name.endsWith('.md')) continue;
      const path = join(knowledgeDir, name);
      try {
        const record = JSON.parse(readFileSync(path, 'utf8').split('\n')[1] ?? '{}') as {
          botId?: string;
        };
        if ((botIds as (string | undefined)[]).includes(record.botId)) {
          unlinkSync(path);
          removedNotes += 1;
        }
      } catch {
        console.log(`  skipped note ${name}: unreadable record`);
      }
    }
  }

  const lock = await acquireCoordinatorLock(join(dataDir, 'coordinator.lock'));
  const deleted: Record<string, number | bigint> = {};
  const remove = (table: string, column: string, values: Id[]) => {
    if (!values.length) return;
    try {
      const result = db
        .prepare(`DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${placeholders(values)})`)
        .run(...values);
      if (result.changes) deleted[`${table}.${column}`] = result.changes;
    } catch (error) {
      console.log(`  skipped ${table}.${column}: ${(error as Error).message}`);
    }
  };
  try {
    db.exec('BEGIN IMMEDIATE');
    for (const table of tables(db)) {
      if (table === 'chats' || table === 'bots') continue;
      const cols = columns(db, table);
      if (cols.includes('botId')) remove(table, 'botId', botIds);
      else if (cols.includes('chatId')) remove(table, 'chatId', chats);
      if (cols.includes('runId')) remove(table, 'runId', runIds);
    }
    remove('chats', 'botId', botIds);
    db.prepare(`DELETE FROM bots WHERE id IN (${placeholders(botIds)})`).run(...botIds);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
    await lock.release();
  }

  if (existsSync(join(dataDir, 'pi.sqlite')) && conversationIds.length) {
    const pi = new DatabaseSync(join(dataDir, 'pi.sqlite'));
    try {
      pi.exec('BEGIN IMMEDIATE');
      for (const [table, column] of [
        ['entries', 'conversation_id'],
        ['submissions', 'conversation_id'],
        ['tasks', 'conversation_id'],
        ['conversations', 'id'],
      ] as const) {
        try {
          pi.prepare(
            `DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${placeholders(conversationIds)})`,
          ).run(...conversationIds);
        } catch (error) {
          console.log(`  skipped pi.${table}: ${(error as Error).message}`);
        }
      }
      pi.exec('COMMIT');
    } catch (error) {
      pi.exec('ROLLBACK');
      throw error;
    } finally {
      pi.close();
    }
  }

  console.log(`Knowledge notes removed: ${removedNotes}`);

  console.log('Deleted:');
  for (const [table, count] of Object.entries(deleted).sort()) console.log(`  ${table}: ${count}`);
  console.log(`Bots removed: ${bots.length}; chats removed: ${chats.length}`);
}
main(process.argv.slice(2)).catch((error) => {
  console.error(`remove-eval-bots: ${error.message}`);
  process.exitCode = 1;
});
