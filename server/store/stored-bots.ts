import { randomUUID } from 'node:crypto';

import { required } from '../access/index.ts';

import type { BotInput, BotRow } from './rows.ts';

import type { Store } from './store.ts';

import { botName } from './stored-bot-name.ts';

export function storeBots(store: Pick<Store, 'db' | 'reads'>): BotRow[] {
  const read = () => store.db.prepare('SELECT * FROM bots ORDER BY created').all() as BotRow[];
  return store.reads.memo('bots', read)?.map((bot) => ({ ...bot })) ?? read();
}

export function storeFaces(store: Pick<Store, 'db'>): Map<string, string> {
  return new Map(
    (
      store.db.prepare('SELECT botId,face FROM bot_faces').all() as {
        botId: string;
        face: string;
      }[]
    ).map((row): [string, string] => [row.botId, row.face]),
  );
}

export function storeFace(store: Pick<Store, 'db'>, botId: string): string | null {
  return (
    (
      store.db.prepare('SELECT face FROM bot_faces WHERE botId=?').get(botId) as
        | { face: string }
        | undefined
    )?.face ?? null
  );
}

export function storeWriteFace(store: Pick<Store, 'db'>, botId: string, face: unknown): void {
  if (face === null) store.db.prepare('DELETE FROM bot_faces WHERE botId=?').run(botId);
  else
    store.db
      .prepare(
        'INSERT INTO bot_faces VALUES (?,?,?) ON CONFLICT(botId) DO UPDATE SET face=excluded.face,updated=excluded.updated',
      )
      .run(botId, JSON.stringify(face), Date.now());
}

export function storeBot(store: Pick<Store, 'db'>, id: string): BotRow {
  const bot = (store.db
    .prepare('SELECT * FROM bots WHERE id = ? OR name = ? COLLATE NOCASE')
    .get(id, id) ??
    store.db
      .prepare(
        'SELECT b.* FROM bot_aliases a JOIN bots b ON b.id = a.botId WHERE a.name = ? COLLATE NOCASE',
      )
      .get(id)) as BotRow | undefined;
  if (!bot) throw new Error('Bot not found.');
  return bot;
}

export function storeAliases(store: Pick<Store, 'db'>): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of store.db
    .prepare('SELECT name,botId FROM bot_aliases ORDER BY since DESC, rowid DESC')
    .all() as { name: string; botId: string }[])
    map.set(row.botId, [...(map.get(row.botId) ?? []), row.name]);
  return map;
}

export function storeNameProblem(
  store: Pick<Store, 'bots' | 'aliasProblem'>,
  name: string,
  botId: string | null = null,
): string | null {
  const wanted = name.toLowerCase();
  const holder = store.bots().find((bot) => bot.id !== botId && bot.name.toLowerCase() === wanted);
  if (holder) return `A bot named "${holder.name}" already exists. Choose another name.`;
  return store.aliasProblem(name, botId);
}

export function storeAliasProblem(
  store: Pick<Store, 'db'>,
  name: string,
  botId: string | null = null,
): string | null {
  const wanted = name.toLowerCase();
  const alias = (
    store.db
      .prepare(
        'SELECT a.name, b.name AS current FROM bot_aliases a JOIN bots b ON b.id = a.botId WHERE a.botId IS NOT ?',
      )
      .all(botId) as { name: string; current: string }[]
  ).find((row) => row.name.toLowerCase() === wanted);
  return alias
    ? `"${alias.name}" is a former name of ${alias.current}, so messages to it still reach ${alias.current}. Release it from ${alias.current}’s Details first.`
    : null;
}

export function storeCreateBot(
  store: Pick<Store, 'bots' | 'aliasProblem' | 'db' | 'writeFace'>,
  input: BotInput,
  face: unknown = null,
): BotRow {
  if (store.bots().length >= 32) throw new Error('MVP limit: 32 bots.');
  const bot = {
    id: randomUUID(),
    name: botName(input.name),
    instructions: required(input.instructions, 'Instructions'),
    provider: required(input.provider, 'Provider', 100),
    model: required(input.model, 'Model', 120),
    created: new Date().toISOString(),
  };
  const problem = store.aliasProblem(bot.name);
  if (problem) throw new Error(problem);
  store.db
    .prepare('INSERT INTO bots VALUES (?, ?, ?, ?, ?, ?)')
    .run(bot.id, bot.name, bot.instructions, bot.provider, bot.model, bot.created);
  if (face !== null) store.writeFace(bot.id, face);
  return bot;
}
