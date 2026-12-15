import type { DatabaseSync } from 'node:sqlite';

type Scrub = { botId: string; botName: string; chatIds: readonly string[] };
type Removed = Record<string, number>;
type Row = Record<string, string>;

const ID_LISTS = [
  { table: 'vault_secrets', key: 'id', column: 'bots' },
  { table: 'execution_workers', key: 'id', column: 'bots' },
  { table: 'execution_enrollments', key: 'hash', column: 'bots' },
  { table: 'user_skills', key: 'id', column: 'scope' },
  { table: 'group_messages', key: 'id', column: 'addressed' },
  { table: 'group_message_inputs', key: 'messageId', column: 'addressedJson' },
] as const;
const NAMING_ROWS = [
  { table: 'sharing_actions', column: 'result' },
  { table: 'work_item_actions', column: 'result' },
  { table: 'work_watch_actions', column: 'result' },
  { table: 'constraint_actions', column: 'result' },
  { table: 'group_actions', column: 'result' },
  { table: 'dream_all_previews', column: 'bots' },
  { table: 'standing_tainted', column: 'id' },
] as const;

const WORD = /[\p{L}\p{N}]/u;

function namesWholeWord(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? '';
    const after = text[at + name.length] ?? '';
    if (!WORD.test(before) && !WORD.test(after)) return true;
  }
  return false;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function without(value: unknown, id: string): unknown {
  if (Array.isArray(value))
    return value.filter((item) => item !== id).map((item) => without(item, id));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== id)
        .map(([key, item]) => [key, without(item, id)]),
    );
  return value;
}

export function removeBotReferences(db: DatabaseSync, { botId, botName, chatIds }: Scrub): Removed {
  const tables = new Set(
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((row) => row.name),
  );
  const removed: Removed = {};
  const count = (table: string, changes: number | bigint) => {
    if (changes) removed[table] = (removed[table] ?? 0) + Number(changes);
  };
  const deleteWhere = (table: string, where: string, ...args: string[]) => {
    if (tables.has(table))
      count(table, db.prepare(`DELETE FROM ${quote(table)} WHERE ${where}`).run(...args).changes);
  };

  for (const id of [botId, ...chatIds])
    deleteWhere('preference_audit', "substr(setting, -(length(?) + 1)) = ':' || ?", id, id);
  for (const table of ['native_skill_scopes', 'native_skill_audit'])
    deleteWhere(table, 'scope = ?', `bot:${botId}`);
  for (const id of chatIds)
    deleteWhere('push_sent', "substr(key, 1, length(?) + 1) = ? || ':'", id, id);
  if (botName && tables.has('activity')) {
    const lines = db
      .prepare('SELECT id, text FROM activity WHERE chatId IS NULL AND instr(text, ?) > 0')
      .all(botName) as { id: number; text: string }[];
    for (const line of lines.filter((row) => namesWholeWord(row.text, botName)))
      count('activity', db.prepare('DELETE FROM activity WHERE id = ?').run(line.id).changes);
  }
  deleteWhere('delegated_runs', 'targetBotId = ?', botId);
  deleteWhere('group_members', "kind = 'bot' AND member = ?", botId);
  for (const { table, column } of NAMING_ROWS)
    deleteWhere(table, `instr(${quote(column)}, ?) > 0`, botId);

  if (tables.has('group_message_inputs') && botName)
    db.prepare(
      "UPDATE group_message_inputs SET replyTargetJson = NULL, quoteJson = NULL WHERE json_extract(quoteJson, '$.authorName') = ?",
    ).run(botName);

  for (const { table, key, column } of ID_LISTS) {
    if (!tables.has(table)) continue;
    const rows = db
      .prepare(
        `SELECT ${quote(key)} AS k, ${quote(column)} AS v FROM ${quote(table)} WHERE instr(${quote(column)}, ?) > 0`,
      )
      .all(botId) as Row[];
    for (const row of rows)
      db.prepare(`UPDATE ${quote(table)} SET ${quote(column)} = ? WHERE ${quote(key)} = ?`).run(
        JSON.stringify(without(JSON.parse(row.v!), botId)),
        row.k!,
      );
  }
  return removed;
}
