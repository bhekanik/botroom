import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';

export const conversationLifeCommands = Object.freeze({
  resolve: Object.freeze({ flag: 'resolved', value: 1 }),
  reopen: Object.freeze({ flag: 'resolved', value: 0 }),
  pin: Object.freeze({ flag: 'pinned', value: 1 }),
  unpin: Object.freeze({ flag: 'pinned', value: 0 }),
  exclude: Object.freeze({ flag: 'excluded', value: 1 }),
  include: Object.freeze({ flag: 'excluded', value: 0 }),
});
export type ConversationLifeAction = keyof typeof conversationLifeCommands;
type ConversationLifeRow = {
  chatId: string;
  revision: number;
  resolved: number;
  pinned: number;
  excluded: number;
};
type ConversationLifeActionRow = { id: string; chatId: string; fingerprint: string };
export type ConversationLifeMetadata = {
  chatId: string;
  revision: number;
  resolved: boolean;
  pinned: boolean;
  excluded: boolean;
};
export type ConversationLifeChange = {
  chatId: string;
  expectedRevision: unknown;
  action: ConversationLifeAction;
  actionId: unknown;
};

export function canAutoResolve(
  metadata: Omit<ConversationLifeMetadata, 'chatId'>,
  revision: unknown,
): boolean {
  return (
    metadata.revision === revision && !metadata.pinned && !metadata.excluded && !metadata.resolved
  );
}

export class ConversationLife {
  declare store: Pick<Store, 'db' | 'chat'>;
  declare db: DatabaseSync;
  constructor(store: Pick<Store, 'db' | 'chat'>) {
    this.store = store;
    this.db = store.db;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS conversation_life(chatId TEXT PRIMARY KEY,revision INTEGER NOT NULL,resolved INTEGER NOT NULL,pinned INTEGER NOT NULL,excluded INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS conversation_life_actions(id TEXT PRIMARY KEY,chatId TEXT NOT NULL,fingerprint TEXT NOT NULL);`);
  }
  rows(): Map<string, ConversationLifeRow> {
    const rows = this.db.prepare('SELECT * FROM conversation_life').all() as ConversationLifeRow[];
    return new Map(rows.map((row): [string, ConversationLifeRow] => [row.chatId, row]));
  }
  metadata(
    chatId: string,
    loaded?: ReadonlyMap<string, ConversationLifeRow>,
  ): ConversationLifeMetadata {
    if (!loaded) this.store.chat(chatId);
    const r = loaded
      ? loaded.get(chatId)
      : (this.db.prepare('SELECT * FROM conversation_life WHERE chatId=?').get(chatId) as
          | ConversationLifeRow
          | undefined);
    return {
      chatId,
      revision: r?.revision ?? 1,
      resolved: !!r?.resolved,
      pinned: !!r?.pinned,
      excluded: !!r?.excluded,
    };
  }
  private ensure(chatId: string) {
    this.db.prepare('INSERT OR IGNORE INTO conversation_life VALUES (?,1,0,0,0)').run(chatId);
  }
  change({
    chatId,
    expectedRevision,
    action,
    actionId,
  }: ConversationLifeChange): ConversationLifeMetadata {
    if (
      !Object.hasOwn(conversationLifeCommands, action) ||
      typeof actionId !== 'string' ||
      !actionId ||
      actionId.length > 160
    )
      throw new Error('Choose a bounded conversation lifecycle action.');
    const fingerprint = JSON.stringify([chatId, expectedRevision, action]);
    const prior = this.db
      .prepare('SELECT * FROM conversation_life_actions WHERE id=?')
      .get(actionId) as ConversationLifeActionRow | undefined;
    if (prior) {
      if (prior.chatId !== chatId || prior.fingerprint !== fingerprint)
        throw new Error('Lifecycle replay changed.');
      return this.metadata(chatId);
    }
    const m = this.metadata(chatId);
    if (m.revision !== expectedRevision)
      throw new Error('Conversation lifecycle changed. Refresh before saving.');
    const { flag: field, value } = conversationLifeCommands[action];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.ensure(chatId);
      this.db
        .prepare(`UPDATE conversation_life SET ${field}=?,revision=revision+1 WHERE chatId=?`)
        .run(value, chatId);
      this.db
        .prepare('INSERT INTO conversation_life_actions VALUES (?,?,?)')
        .run(actionId, chatId, fingerprint);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return this.metadata(chatId);
  }
  touch(chatId: string) {
    this.store.chat(chatId);
    this.ensure(chatId);
    this.db
      .prepare('UPDATE conversation_life SET resolved=0,revision=revision+1 WHERE chatId=?')
      .run(chatId);
  }
  resolve(chatId: string, revision: unknown): boolean {
    const m = this.metadata(chatId);
    if (!canAutoResolve(m, revision)) return false;
    this.ensure(chatId);
    this.db
      .prepare('UPDATE conversation_life SET resolved=1,revision=revision+1 WHERE chatId=?')
      .run(chatId);
    return true;
  }
}
