import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WhatsAppConnectionRow, WhatsAppConnectionStatus } from './types.ts';

type ConnectionPatch = {
  ownerPhone?: string;
  botPhone?: string | null;
  botJid?: string | null;
  defaultBotId?: string | null;
  status?: WhatsAppConnectionStatus;
  lastError?: string | null;
  lastConnectedAt?: number | null;
  lastMessageAt?: number | null;
};

export type WhatsAppMessageRow = {
  id: string;
  account: string;
  botId: string | null;
  chatId: string | null;
  waMessageId: string | null;
  runId: string | null;
  direction: 'outbound' | 'inbound';
  createdAt: number;
};

export class WhatsAppStore {
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_connections (
      account TEXT PRIMARY KEY,
      ownerPhone TEXT NOT NULL,
      botPhone TEXT,
      botJid TEXT,
      defaultBotId TEXT,
      status TEXT NOT NULL,
      lastError TEXT,
      lastConnectedAt INTEGER,
      lastMessageAt INTEGER,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )`);
    const connCols = this.db.prepare('PRAGMA table_info(whatsapp_connections)').all() as Array<{
      name: string;
    }>;
    if (!connCols.some((col) => col.name === 'defaultBotId')) {
      this.db.exec('ALTER TABLE whatsapp_connections ADD COLUMN defaultBotId TEXT');
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_auth_state (
      account TEXT NOT NULL,
      key TEXT NOT NULL,
      version INTEGER NOT NULL,
      iv BLOB NOT NULL,
      ciphertext BLOB NOT NULL,
      tag BLOB NOT NULL,
      updated INTEGER NOT NULL,
      PRIMARY KEY(account, key)
    )`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      botId TEXT,
      chatId TEXT,
      waMessageId TEXT,
      runId TEXT,
      direction TEXT NOT NULL,
      createdAt INTEGER NOT NULL
    )`);
    const msgCols = this.db.prepare('PRAGMA table_info(whatsapp_messages)').all() as Array<{
      name: string;
    }>;
    if (!msgCols.some((col) => col.name === 'runId')) {
      this.db.exec('ALTER TABLE whatsapp_messages ADD COLUMN runId TEXT');
    }
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_wa ON whatsapp_messages(account, waMessageId)',
    );
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_account_created ON whatsapp_messages(account, createdAt DESC)',
    );
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_chat_dir_created ON whatsapp_messages(account, chatId, direction, createdAt)',
    );
  }

  getConnection(account: string): WhatsAppConnectionRow | null {
    const row = this.db
      .prepare('SELECT * FROM whatsapp_connections WHERE account=?')
      .get(account) as WhatsAppConnectionRow | undefined;
    return row ?? null;
  }

  listAutoConnectAccounts(): WhatsAppConnectionRow[] {
    return this.db
      .prepare(
        "SELECT c.* FROM whatsapp_connections c WHERE c.status IN ('connected','connecting','reconnecting') AND EXISTS (SELECT 1 FROM whatsapp_auth_state a WHERE a.account=c.account AND a.key='creds')",
      )
      .all() as WhatsAppConnectionRow[];
  }

  resetStalePairing(now: number): number {
    const info = this.db
      .prepare(
        "UPDATE whatsapp_connections SET status='disconnected', lastError='Pairing was interrupted when Botroom restarted. Start linking again.', updatedAt=? WHERE status='pairing'",
      )
      .run(now);
    return Number(info.changes ?? 0);
  }

  upsertConnection(account: string, patch: ConnectionPatch, now: number): WhatsAppConnectionRow {
    const existing = this.getConnection(account);
    const next: WhatsAppConnectionRow = {
      account,
      ownerPhone: patch.ownerPhone ?? existing?.ownerPhone ?? '',
      botPhone: patch.botPhone !== undefined ? patch.botPhone : (existing?.botPhone ?? null),
      botJid: patch.botJid !== undefined ? patch.botJid : (existing?.botJid ?? null),
      defaultBotId:
        patch.defaultBotId !== undefined ? patch.defaultBotId : (existing?.defaultBotId ?? null),
      status: patch.status ?? existing?.status ?? 'disconnected',
      lastError: patch.lastError !== undefined ? patch.lastError : (existing?.lastError ?? null),
      lastConnectedAt:
        patch.lastConnectedAt !== undefined
          ? patch.lastConnectedAt
          : (existing?.lastConnectedAt ?? null),
      lastMessageAt:
        patch.lastMessageAt !== undefined ? patch.lastMessageAt : (existing?.lastMessageAt ?? null),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO whatsapp_connections (
          account, ownerPhone, botPhone, botJid, defaultBotId, status, lastError, lastConnectedAt, lastMessageAt, createdAt, updatedAt
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(account) DO UPDATE SET
          ownerPhone=excluded.ownerPhone,
          botPhone=excluded.botPhone,
          botJid=excluded.botJid,
          defaultBotId=excluded.defaultBotId,
          status=excluded.status,
          lastError=excluded.lastError,
          lastConnectedAt=excluded.lastConnectedAt,
          lastMessageAt=excluded.lastMessageAt,
          updatedAt=excluded.updatedAt`,
      )
      .run(
        next.account,
        next.ownerPhone,
        next.botPhone,
        next.botJid,
        next.defaultBotId,
        next.status,
        next.lastError,
        next.lastConnectedAt,
        next.lastMessageAt,
        next.createdAt,
        next.updatedAt,
      );
    return next;
  }

  hasAuthCreds(account: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM whatsapp_auth_state WHERE account=? AND key='creds' LIMIT 1")
      .get(account) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  clearAuthState(account: string): void {
    this.db.prepare('DELETE FROM whatsapp_auth_state WHERE account=?').run(account);
  }

  recordMessage(input: {
    account: string;
    botId?: string | null;
    chatId?: string | null;
    waMessageId?: string | null;
    runId?: string | null;
    direction: 'outbound' | 'inbound';
    createdAt: number;
  }): string {
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO whatsapp_messages (id, account, botId, chatId, waMessageId, runId, direction, createdAt) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        input.account,
        input.botId ?? null,
        input.chatId ?? null,
        input.waMessageId ?? null,
        input.runId ?? null,
        input.direction,
        input.createdAt,
      );
    return id;
  }

  assignMessageRoute(account: string, waMessageId: string, botId: string, chatId: string): void {
    this.db
      .prepare(
        "UPDATE whatsapp_messages SET botId=?, chatId=? WHERE account=? AND waMessageId=? AND direction='inbound'",
      )
      .run(botId, chatId, account, waMessageId);
  }

  hasMessage(account: string, waMessageId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM whatsapp_messages WHERE account=? AND waMessageId=? LIMIT 1')
      .get(account, waMessageId) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  findMessage(account: string, waMessageId: string): WhatsAppMessageRow | null {
    const row = this.db
      .prepare(
        'SELECT id, account, botId, chatId, waMessageId, runId, direction, createdAt FROM whatsapp_messages WHERE account=? AND waMessageId=? ORDER BY createdAt DESC LIMIT 1',
      )
      .get(account, waMessageId) as WhatsAppMessageRow | undefined;
    return row ?? null;
  }

  latestBotId(account: string): string | null {
    const row = this.db
      .prepare(
        'SELECT botId FROM whatsapp_messages WHERE account=? AND botId IS NOT NULL ORDER BY createdAt DESC LIMIT 1',
      )
      .get(account) as { botId: string } | undefined;
    return row?.botId ?? null;
  }

  hasOutboundSince(account: string, chatId: string, sinceMs: number): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 AS found FROM whatsapp_messages WHERE account=? AND chatId=? AND direction='outbound' AND createdAt>=? LIMIT 1",
      )
      .get(account, chatId, sinceMs) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  hasOutboundForRun(account: string, chatId: string, runId: string, sinceMs?: number): boolean {
    const row =
      sinceMs !== undefined
        ? (this.db
            .prepare(
              "SELECT 1 AS found FROM whatsapp_messages WHERE account=? AND chatId=? AND direction='outbound' AND (runId=? OR (runId IS NULL AND createdAt>=?)) LIMIT 1",
            )
            .get(account, chatId, runId, sinceMs) as { found: number } | undefined)
        : (this.db
            .prepare(
              "SELECT 1 AS found FROM whatsapp_messages WHERE account=? AND chatId=? AND direction='outbound' AND runId=? LIMIT 1",
            )
            .get(account, chatId, runId) as { found: number } | undefined);
    return Boolean(row?.found);
  }

  pruneMessages(cutoffMs: number): number {
    const info = this.db
      .prepare(
        `DELETE FROM whatsapp_messages
         WHERE createdAt < ?
           AND id NOT IN (
             SELECT id FROM (
               SELECT id, ROW_NUMBER() OVER (PARTITION BY account ORDER BY createdAt DESC) AS rn
               FROM whatsapp_messages
               WHERE botId IS NOT NULL
             ) WHERE rn = 1
           )`,
      )
      .run(cutoffMs);
    return Number(info.changes ?? 0);
  }
}
