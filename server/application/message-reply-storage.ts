import type { DatabaseSync } from 'node:sqlite';
import { MessageQuote, type MessageQuoteValue } from '../../contracts/index.ts';

export class MessageReplyStorage {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS message_reply_sources (
      chatId TEXT NOT NULL, requestId TEXT NOT NULL, quoteJson TEXT,
      PRIMARY KEY(chatId,requestId)
    ) STRICT`);
  }

  read(chatId: string, requestId: string): MessageQuoteValue | null {
    const row = this.#db
      .prepare('SELECT quoteJson FROM message_reply_sources WHERE chatId=? AND requestId=?')
      .get(chatId, requestId);
    return typeof row?.quoteJson === 'string'
      ? MessageQuote.parse(JSON.parse(row.quoteJson))
      : null;
  }

  admit(chatId: string, requestId: string, quote: MessageQuoteValue | null) {
    if (!this.#db.isTransaction) throw new Error('A reply must commit with its message admission.');
    const json = quote === null ? null : JSON.stringify(MessageQuote.parse(quote));
    const prior = this.#db
      .prepare('SELECT quoteJson FROM message_reply_sources WHERE chatId=? AND requestId=?')
      .get(chatId, requestId);
    if (prior) {
      if (prior.quoteJson !== json) throw new Error('A replayed message changed its reply target.');
      return;
    }
    this.#db
      .prepare('INSERT INTO message_reply_sources VALUES (?,?,?)')
      .run(chatId, requestId, json);
  }
}
