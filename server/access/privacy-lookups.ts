import type { DatabaseSync } from 'node:sqlite';

export type PrivacyChatRow = {
  id: string;
  rootId: string;
  parentId: string | null;
  botId: string;
  lineage: string;
};
export interface PrivacyGroups {
  groupOfChat(chatId: unknown): string | null | undefined;
  people(groupId: string): string[];
  bots(groupId: string): string[];
  backingChats(): Map<string, string>;
  listFor(account: string): { id: string }[];
}
export interface PrivacyLookups {
  chat(chatId: string): PrivacyChatRow | undefined;
  rootOf(chatId: string): string | undefined;
  chatOwner(rootId: string): string | undefined;
  botOwner(botId: string): string | undefined;
  botShares(botId: string): string[];
  botSharees(botId: string): string[];
  botExists(botId: string): boolean;
  threadKind(chatId: string): unknown;
  groupOfChat(chatId: unknown): string | null | undefined;
  groupPeople(groupId: string): string[];
}
type Source = {
  db: DatabaseSync;
  store: { thread(chatId: string): { kind?: unknown } | null | undefined };
  groups?: PrivacyGroups;
};
type AccountRow = { account: string };

export function rowLookups(source: Source): PrivacyLookups {
  const { db } = source;
  return {
    chat: (chatId) =>
      db
        .prepare('SELECT id, rootId, parentId, botId, lineage FROM chats WHERE id=?')
        .get(chatId) as PrivacyChatRow | undefined,
    rootOf: (chatId) =>
      (
        db.prepare('SELECT rootId FROM chats WHERE id=?').get(chatId) as
          | { rootId: string }
          | undefined
      )?.rootId,
    chatOwner: (rootId) =>
      (
        db.prepare('SELECT account FROM chat_owners WHERE chatId=?').get(rootId) as
          | AccountRow
          | undefined
      )?.account,
    botOwner: (botId) =>
      (
        db.prepare('SELECT account FROM bot_owners WHERE botId=?').get(botId) as
          | AccountRow
          | undefined
      )?.account,
    botShares: (botId) =>
      (db.prepare('SELECT account FROM bot_shares WHERE botId=?').all(botId) as AccountRow[]).map(
        (row) => row.account,
      ),
    botSharees: (botId) =>
      (
        db
          .prepare('SELECT account FROM bot_shares WHERE botId=? ORDER BY created, account')
          .all(botId) as AccountRow[]
      ).map((row) => row.account),
    botExists: (botId) => db.prepare('SELECT 1 FROM bots WHERE id=?').get(botId) !== undefined,
    threadKind: (chatId) => source.store.thread(chatId)?.kind,
    groupOfChat: (chatId) => source.groups?.groupOfChat(chatId),
    groupPeople: (groupId) => source.groups!.people(groupId),
  };
}

function once<Value>(load: () => Value): () => Value {
  let value: { loaded: Value } | null = null;
  return () => (value ??= { loaded: load() }).loaded;
}

function keyed<Value>(load: (key: string) => Value): (key: string) => Value {
  const values = new Map<string, Value>();
  return (key) => {
    if (!values.has(key)) values.set(key, load(key));
    return values.get(key) as Value;
  };
}

export function batchedLookups(source: Source): PrivacyLookups {
  const { db } = source;
  const chats = once(
    () =>
      new Map(
        (
          db
            .prepare('SELECT id, rootId, parentId, botId, lineage FROM chats')
            .all() as PrivacyChatRow[]
        ).map((row): [string, PrivacyChatRow] => [row.id, row]),
      ),
  );
  const accounts = (sql: string) =>
    once(
      () =>
        new Map(
          (db.prepare(sql).all() as { id: string; account: string }[]).map(
            (row): [string, string] => [row.id, row.account],
          ),
        ),
    );
  const chatOwners = accounts('SELECT chatId AS id, account FROM chat_owners');
  const botOwners = accounts('SELECT botId AS id, account FROM bot_owners');
  const sharesBy = (sql: string) =>
    once(() => {
      const byBot = new Map<string, string[]>();
      for (const row of db.prepare(sql).all() as { botId: string; account: string }[])
        byBot.set(row.botId, [...(byBot.get(row.botId) ?? []), row.account]);
      return byBot;
    });
  const shares = sharesBy('SELECT botId, account FROM bot_shares ORDER BY botId, account');
  const sharees = sharesBy('SELECT botId, account FROM bot_shares ORDER BY created, account');
  const bots = once(
    () =>
      new Set((db.prepare('SELECT id FROM bots').all() as { id: string }[]).map((row) => row.id)),
  );
  const threadKinds = once(
    () =>
      new Map(
        (
          db.prepare('SELECT chatId, kind FROM threads').all() as { chatId: string; kind: string }[]
        ).map((row): [string, string] => [row.chatId, row.kind]),
      ),
  );
  const backing = once(() => source.groups?.backingChats() ?? new Map<string, string>());
  const people = keyed((groupId) => source.groups!.people(groupId));
  return {
    chat: (chatId) => chats().get(chatId),
    rootOf: (chatId) => chats().get(chatId)?.rootId,
    chatOwner: (rootId) => chatOwners().get(rootId),
    botOwner: (botId) => botOwners().get(botId),
    botShares: (botId) => shares().get(botId) ?? [],
    botSharees: (botId) => sharees().get(botId) ?? [],
    botExists: (botId) => bots().has(botId),
    threadKind: (chatId) => threadKinds().get(chatId),
    groupOfChat: (chatId) => {
      if (!source.groups) return undefined;
      const root = typeof chatId === 'string' ? chats().get(chatId)?.rootId : undefined;
      return root ? (backing().get(root) ?? null) : null;
    },
    groupPeople: people,
  };
}
