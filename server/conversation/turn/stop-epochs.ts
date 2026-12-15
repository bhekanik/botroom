import type { DatabaseSync } from 'node:sqlite';

export class StopEpochs {
  #db: DatabaseSync;
  #cache = new Map<string, number | undefined>();
  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(
      'CREATE TABLE IF NOT EXISTS chat_stop_epochs (chatId TEXT PRIMARY KEY, epoch INTEGER NOT NULL)',
    );
  }
  get(chatId: string): number | undefined {
    if (this.#cache.has(chatId)) return this.#cache.get(chatId);
    const row = this.#db
      .prepare('SELECT epoch FROM chat_stop_epochs WHERE chatId=?')
      .get(chatId) as { epoch: number } | undefined;
    this.#cache.set(chatId, row?.epoch);
    return row?.epoch;
  }
  set(chatId: string, epoch: number) {
    this.#db
      .prepare(
        'INSERT INTO chat_stop_epochs(chatId,epoch) VALUES (?,?) ON CONFLICT(chatId) DO UPDATE SET epoch=excluded.epoch',
      )
      .run(chatId, epoch);
    this.#cache.set(chatId, epoch);
  }
  bump(chatId: string): number {
    const next = (this.get(chatId) || 0) + 1;
    this.set(chatId, next);
    return next;
  }
  delete(chatId: string) {
    this.#db.prepare('DELETE FROM chat_stop_epochs WHERE chatId=?').run(chatId);
    this.#cache.delete(chatId);
  }
}
