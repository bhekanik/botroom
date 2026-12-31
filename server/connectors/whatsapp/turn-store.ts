import type { DatabaseSync } from 'node:sqlite';
import { decryptKey, encryptKey } from '../../vault/index.ts';

export type WhatsAppTurnRow = {
  account: string;
  waMessageId: string;
  botId: string | null;
  chatId: string | null;
  requestId: string | null;
  rootRunId: string | null;
  status: 'received' | 'working' | 'done';
  body: string | null;
  sentAt: number;
  updatedAt: number;
};

export type WhatsAppFollowRow = {
  account: string;
  chatId: string;
  botId: string;
  afterSeq: number;
  active: number;
  since: number;
};

export type WhatsAppAskRow = {
  account: string;
  waMessageId: string;
  askKey: string;
  chatId: string;
  body: string | null;
  poll: string | null;
  settled: number;
  createdAt: number;
};

export class WhatsAppTurnStore {
  readonly db: DatabaseSync;
  private readonly dataKey: Buffer | null;

  constructor(db: DatabaseSync, dataKey: Buffer | null = null) {
    this.db = db;
    this.dataKey = dataKey;
    this.db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_turns (
      account TEXT NOT NULL,
      waMessageId TEXT NOT NULL,
      botId TEXT,
      chatId TEXT,
      requestId TEXT,
      rootRunId TEXT,
      status TEXT NOT NULL,
      body TEXT,
      sentAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      PRIMARY KEY(account, waMessageId)
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_turns_open ON whatsapp_turns(status, updatedAt);
    CREATE INDEX IF NOT EXISTS idx_whatsapp_turns_request ON whatsapp_turns(account, requestId);
    CREATE TABLE IF NOT EXISTS whatsapp_follow (
      account TEXT NOT NULL,
      chatId TEXT NOT NULL,
      botId TEXT NOT NULL,
      afterSeq INTEGER NOT NULL,
      active INTEGER NOT NULL,
      since INTEGER NOT NULL,
      PRIMARY KEY(account, chatId)
    );
    CREATE TABLE IF NOT EXISTS whatsapp_asks (
      account TEXT NOT NULL,
      waMessageId TEXT NOT NULL,
      askKey TEXT NOT NULL,
      chatId TEXT NOT NULL,
      body TEXT,
      poll TEXT,
      settled INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      PRIMARY KEY(account, waMessageId)
    );
    CREATE INDEX IF NOT EXISTS idx_whatsapp_asks_key ON whatsapp_asks(account, askKey);`);
  }

  private seal(account: string, field: string, text: string | null): string | null {
    if (text === null || !this.dataKey) return null;
    const { iv, ciphertext, tag } = encryptKey(this.dataKey, account, `whatsapp:${field}`, text);
    return [iv, tag, ciphertext].map((part) => part.toString('base64')).join('.');
  }

  private unseal(account: string, field: string, sealed: string | null): string | null {
    if (!sealed || !this.dataKey) return null;
    const [iv, tag, ciphertext] = sealed.split('.').map((part) => Buffer.from(part, 'base64'));
    try {
      return decryptKey(this.dataKey, account, `whatsapp:${field}`, {
        iv: iv!,
        tag: tag!,
        ciphertext: ciphertext!,
      });
    } catch {
      return null;
    }
  }

  private readTurn(row: unknown): WhatsAppTurnRow | null {
    const turn = row as WhatsAppTurnRow | undefined;
    return turn
      ? {
          ...turn,
          body: this.unseal(turn.account, `turn:${turn.waMessageId}`, turn.body),
        }
      : null;
  }

  openTurn(account: string, waMessageId: string, body: string, sentAt: number, now: number): void {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO whatsapp_turns (account, waMessageId, status, body, sentAt, updatedAt) VALUES (?,?,'received',?,?,?)",
      )
      .run(account, waMessageId, this.seal(account, `turn:${waMessageId}`, body), sentAt, now);
  }

  rewriteTurn(account: string, waMessageId: string, body: string): void {
    this.db
      .prepare('UPDATE whatsapp_turns SET body=? WHERE account=? AND waMessageId=?')
      .run(this.seal(account, `turn:${waMessageId}`, body), account, waMessageId);
  }

  routeTurn(account: string, waMessageId: string, botId: string | null): void {
    this.db
      .prepare(
        "UPDATE whatsapp_turns SET botId=? WHERE account=? AND waMessageId=? AND status<>'done' AND rootRunId IS NULL",
      )
      .run(botId, account, waMessageId);
  }

  isFinished(account: string, waMessageId: string): boolean {
    const row = this.db
      .prepare('SELECT status FROM whatsapp_turns WHERE account=? AND waMessageId=?')
      .get(account, waMessageId) as { status: string } | undefined;
    return row?.status === 'done';
  }

  admitTurn(
    account: string,
    waMessageId: string,
    turn: { botId: string; chatId: string; requestId: string },
    now: number,
  ): void {
    this.db
      .prepare(
        "UPDATE whatsapp_turns SET botId=?, chatId=?, requestId=?, status='working', updatedAt=? WHERE account=? AND waMessageId=?",
      )
      .run(turn.botId, turn.chatId, turn.requestId, now, account, waMessageId);
  }

  bindTurnRun(account: string, requestId: string, rootRunId: string): void {
    this.db
      .prepare('UPDATE whatsapp_turns SET rootRunId=? WHERE account=? AND requestId=?')
      .run(rootRunId, account, requestId);
  }

  finishTurn(account: string, waMessageId: string, now: number): void {
    this.db
      .prepare(
        "UPDATE whatsapp_turns SET status='done', updatedAt=? WHERE account=? AND waMessageId=? AND status<>'done'",
      )
      .run(now, account, waMessageId);
  }

  turn(account: string, waMessageId: string): WhatsAppTurnRow | null {
    return this.readTurn(
      this.db
        .prepare('SELECT * FROM whatsapp_turns WHERE account=? AND waMessageId=?')
        .get(account, waMessageId),
    );
  }

  versionsOf(account: string, waMessageId: string): WhatsAppTurnRow[] {
    const edits = `edit-${waMessageId}-`;
    return this.db
      .prepare(
        `SELECT * FROM whatsapp_turns WHERE account=? AND (waMessageId=? OR substr(waMessageId,1,?)=?)
         ORDER BY waMessageId<>?, sentAt, rowid`,
      )
      .all(account, waMessageId, edits.length, edits, waMessageId)
      .map((row) => this.readTurn(row)!);
  }

  turnsOfRequest(account: string, requestId: string): WhatsAppTurnRow[] {
    return this.db
      .prepare(
        'SELECT * FROM whatsapp_turns WHERE account=? AND requestId=? ORDER BY sentAt, rowid',
      )
      .all(account, requestId)
      .map((row) => this.readTurn(row)!);
  }

  moveTurn(account: string, waMessageId: string, botId: string): void {
    this.db
      .prepare('UPDATE whatsapp_turns SET botId=? WHERE account=? AND waMessageId=?')
      .run(botId, account, waMessageId);
  }

  turnsOfRoot(account: string, rootRunId: string, requestId: string): WhatsAppTurnRow[] {
    return this.db
      .prepare(
        `SELECT * FROM whatsapp_turns WHERE account=? AND (
           requestId=? OR rootRunId=? OR rootRunId IN (
             SELECT rootRunId FROM whatsapp_turns WHERE account=? AND requestId=?
           )
         ) ORDER BY sentAt`,
      )
      .all(account, requestId, rootRunId, account, requestId)
      .map((row) => this.readTurn(row)!);
  }

  openTurns(account: string, status: 'received' | 'working'): WhatsAppTurnRow[] {
    return this.db
      .prepare('SELECT * FROM whatsapp_turns WHERE account=? AND status=? ORDER BY sentAt')
      .all(account, status)
      .map((row) => this.readTurn(row)!);
  }

  follow(account: string, chatId: string, botId: string, afterSeq: number, now: number): void {
    this.db
      .prepare(
        `INSERT INTO whatsapp_follow (account, chatId, botId, afterSeq, active, since) VALUES (?,?,?,?,1,?)
         ON CONFLICT(account, chatId) DO UPDATE SET
           since=CASE WHEN active=0 THEN excluded.since ELSE since END,
           active=1,
           botId=excluded.botId`,
      )
      .run(account, chatId, botId, afterSeq, now);
  }

  follows(account: string): WhatsAppFollowRow[] {
    return this.db
      .prepare('SELECT * FROM whatsapp_follow WHERE account=? ORDER BY since')
      .all(account) as WhatsAppFollowRow[];
  }

  advanceFollow(account: string, chatId: string, afterSeq: number, active: boolean): void {
    this.db
      .prepare('UPDATE whatsapp_follow SET afterSeq=?, active=? WHERE account=? AND chatId=?')
      .run(afterSeq, active ? 1 : 0, account, chatId);
  }

  recordAsk(
    account: string,
    ask: {
      waMessageId: string;
      askKey: string;
      chatId: string;
      body: string;
      poll: string | null;
    },
    now: number,
  ): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO whatsapp_asks (account, waMessageId, askKey, chatId, body, poll, settled, createdAt) VALUES (?,?,?,?,?,?,0,?)',
      )
      .run(
        account,
        ask.waMessageId,
        ask.askKey,
        ask.chatId,
        this.seal(account, `ask:${ask.waMessageId}`, ask.body),
        this.seal(account, `poll:${ask.waMessageId}`, ask.poll),
        now,
      );
  }

  private readAsk(row: unknown): WhatsAppAskRow | null {
    const ask = row as WhatsAppAskRow | undefined;
    return ask
      ? {
          ...ask,
          body: this.unseal(ask.account, `ask:${ask.waMessageId}`, ask.body),
          poll: this.unseal(ask.account, `poll:${ask.waMessageId}`, ask.poll),
        }
      : null;
  }

  ask(account: string, waMessageId: string): WhatsAppAskRow | null {
    return this.readAsk(
      this.db
        .prepare('SELECT * FROM whatsapp_asks WHERE account=? AND waMessageId=?')
        .get(account, waMessageId),
    );
  }

  askShown(account: string, askKey: string): { first: number; last: number } | null {
    const row = this.db
      .prepare(
        'SELECT MIN(createdAt) AS first, MAX(createdAt) AS last FROM whatsapp_asks WHERE account=? AND askKey=?',
      )
      .get(account, askKey) as { first: number | null; last: number | null };
    return row.first === null ? null : { first: row.first, last: row.last! };
  }

  hasAsk(account: string, askKey: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 AS found FROM whatsapp_asks WHERE account=? AND askKey=? LIMIT 1')
        .get(account, askKey),
    );
  }

  askedSince(account: string, chatId: string, since: number): boolean {
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 AS found FROM whatsapp_asks WHERE account=? AND chatId=? AND createdAt>=? LIMIT 1',
        )
        .get(account, chatId, since),
    );
  }

  openAsks(account: string): WhatsAppAskRow[] {
    return this.db
      .prepare(
        "SELECT * FROM whatsapp_asks WHERE account=? AND settled=0 AND askKey NOT LIKE 'poll:%' ORDER BY createdAt",
      )
      .all(account)
      .map((row) => this.readAsk(row)!);
  }

  settleAsk(account: string, askKey: string): void {
    this.db
      .prepare('UPDATE whatsapp_asks SET settled=1, body=NULL WHERE account=? AND askKey=?')
      .run(account, askKey);
  }
}
