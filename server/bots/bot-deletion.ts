import type { DatabaseSync } from 'node:sqlite';
import { conversationChats, deleteRowsOwnedThroughRuns, KEPT } from '../store/index.ts';
import { helperReportFile } from '../tools/index.ts';
import { removeBotReferences } from './bot-references.ts';

export type BotDeletionCode =
  | 'invalid_bot'
  | 'bot_not_found'
  | 'bot_not_owned'
  | 'confirm_name_mismatch'
  | 'still_stopping'
  | 'computers_not_removed';
type NamedBot = { id: string; name: string };
export type RemovedRows = Record<string, number>;
export type BotDeletionRequest = {
  botId: unknown;
  confirmName: unknown;
  owns?: (botId: string) => boolean;
};
export type BotDeletionHooks = {
  beforeDelete?: (bot: NamedBot) => void;
  log?: (botId: string, removed: RemovedRows) => void;
};
export type BotDeletionResult = {
  botId: string;
  name: string;
  chats: number;
  removed: RemovedRows;
  skipped: Record<string, string>;
  attachmentIds: string[];
};
type DeletionStore = { db: DatabaseSync };

export class BotDeletionError extends Error {
  declare code: BotDeletionCode;
  constructor(code: BotDeletionCode) {
    super(code);
    this.name = 'BotDeletionError';
    this.code = code;
  }
}

const REFERENCING = new Set(['bots', 'chats']);
const BOT_COLUMNS = ['botId', 'bot_id'];
const CHAT_COLUMNS = ['chatId', 'chat_id'];
const columnOf = (db: DatabaseSync, table: string, names: string[]) =>
  (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[])
    .map((row) => row.name)
    .find((name) => names.includes(name));
const countRows = (db: DatabaseSync, table: string) => {
  try {
    return (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
  } catch {
    return 0;
  }
};

function botReferences(db: DatabaseSync) {
  const tables = (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  ).map((row) => row.name);
  const byBot: string[] = [],
    byChat: string[] = [];
  for (const table of tables) {
    if (table === 'bots') continue;
    const columns = (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(
      (row) => row.name,
    );
    if (BOT_COLUMNS.some((column) => columns.includes(column))) byBot.push(table);
    if (CHAT_COLUMNS.some((column) => columns.includes(column))) byChat.push(table);
  }
  return { byBot, byChat };
}

export function botChatIds(db: DatabaseSync, botId: string): string[] {
  const own = (db.prepare('SELECT id FROM chats WHERE botId=?').all(botId) as { id: string }[]).map(
    (row) => row.id,
  );
  const reach = new Set(own),
    queue = [...own];
  while (queue.length) {
    const id = queue.pop()!;
    const found = [
      ...conversationChats(db, id),
      ...(db.prepare('SELECT id FROM chats WHERE parentId=?').all(id) as { id: string }[]).map(
        (row) => row.id,
      ),
    ];
    for (const next of found)
      if (!reach.has(next)) {
        reach.add(next);
        queue.push(next);
      }
  }
  return [...reach];
}

export function checkBotDeletion(
  store: DeletionStore,
  { botId, confirmName, owns = () => false }: BotDeletionRequest,
): NamedBot {
  if (typeof botId !== 'string' || !botId) throw new BotDeletionError('invalid_bot');
  const bot = store.db.prepare('SELECT id, name FROM bots WHERE id=?').get(botId) as
    | NamedBot
    | undefined;
  if (!bot) throw new BotDeletionError('bot_not_found');
  if (!owns(botId)) throw new BotDeletionError('bot_not_owned');
  if (typeof confirmName !== 'string' || confirmName.trim() !== bot.name)
    throw new BotDeletionError('confirm_name_mismatch');
  return bot;
}

export function deleteBot(
  store: DeletionStore,
  {
    botId,
    confirmName,
    owns = () => false,
    beforeDelete = () => {},
    log = () => {},
  }: BotDeletionRequest & BotDeletionHooks & { botId: string },
): BotDeletionResult {
  const bot = checkBotDeletion(store, { botId, confirmName, owns });

  const db = store.db;
  const chatIds = botChatIds(db, botId);
  const ownChatIds = (
    db.prepare('SELECT id FROM chats WHERE botId=?').all(botId) as { id: string }[]
  ).map((row) => row.id);
  const attachmentIds =
    chatIds.length &&
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachments'").get()
      ? (
          db
            .prepare(
              `SELECT id FROM attachments WHERE chatId IN (${chatIds.map(() => '?').join(',')})`,
            )
            .all(...chatIds) as { id: string }[]
        ).map((row) => row.id)
      : [];
  const references = botReferences(db);
  const removed: RemovedRows = {},
    skipped: Record<string, string> = {};

  beforeDelete(bot);
  const own = !db.isTransaction;
  if (own) db.exec('BEGIN IMMEDIATE');
  try {
    for (const counts of [
      deleteRowsOwnedThroughRuns(db, { botId, chatIds }),
      removeBotReferences(db, { botId, botName: bot.name, chatIds }),
    ])
      for (const [table, rows] of Object.entries(counts))
        removed[table] = (removed[table] ?? 0) + rows;
    for (const table of references.byBot) {
      try {
        const before = countRows(db, table);
        db.prepare(`DELETE FROM "${table}" WHERE ${columnOf(db, table, BOT_COLUMNS)}=?`).run(botId);
        const after = countRows(db, table);
        if (before !== after) removed[table] = (removed[table] ?? 0) + (before - after);
      } catch (error) {
        skipped[table] = String((error as { message?: unknown }).message).slice(0, 160);
      }
    }
    if (chatIds.length) {
      const marks = chatIds.map(() => '?').join(',');
      for (const table of references.byChat) {
        const ids =
          (KEPT as Readonly<Record<string, string>>)[table] && columnOf(db, table, BOT_COLUMNS)
            ? ownChatIds
            : chatIds;
        if (!ids.length) continue;
        try {
          const before = countRows(db, table);
          db.prepare(
            `DELETE FROM "${table}" WHERE ${columnOf(db, table, CHAT_COLUMNS)} IN (${ids.map(() => '?').join(',')})`,
          ).run(...ids);
          const after = countRows(db, table);
          if (before !== after) removed[table] = (removed[table] ?? 0) + (before - after);
        } catch (error) {
          skipped[table] = String((error as { message?: unknown }).message).slice(0, 160);
        }
      }
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='helper_runs'").get())
        db.prepare(`DELETE FROM helper_runs WHERE childChatId IN (${marks})`).run(...chatIds);
      if (
        db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='delegated_runs'").get()
      ) {
        const result = db
          .prepare(
            `DELETE FROM delegated_runs WHERE parentChatId IN (${marks}) OR childChatId IN (${marks})`,
          )
          .run(...chatIds, ...chatIds);
        if (result.changes)
          removed.delegated_runs = (removed.delegated_runs ?? 0) + (result.changes as number);
      }
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='artifacts'").get())
        db.prepare(`DELETE FROM artifacts WHERE jobId IN (${marks})`).run(
          ...chatIds.map(helperReportFile),
        );
      db.prepare(`DELETE FROM chats WHERE id IN (${marks})`).run(...chatIds);
      removed.chats = chatIds.length;
    }
    db.prepare('DELETE FROM bots WHERE id=?').run(botId);
    removed.bots = 1;
    if (own) db.exec('COMMIT');
  } catch (error) {
    if (own && db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
  log(botId, removed);
  return { botId, name: bot.name, chats: chatIds.length, removed, skipped, attachmentIds };
}
