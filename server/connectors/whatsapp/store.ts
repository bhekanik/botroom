import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { TOOL_MARK } from './run-marks.ts';
import { WhatsAppTurnStore } from './turn-store.ts';
import type {
  WhatsAppConnectionRow,
  WhatsAppConnectionStatus,
  WhatsAppVoiceReplies,
} from './types.ts';

type ConnectionPatch = {
  ownerPhone?: string;
  botPhone?: string | null;
  botJid?: string | null;
  defaultBotId?: string | null;
  voiceReplies?: WhatsAppVoiceReplies;
  followUps?: boolean;
  linkedAt?: number | null;
  welcomedAt?: number | null;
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

export class WhatsAppStore extends WhatsAppTurnStore {
  constructor(db: DatabaseSync, dataKey: Buffer | null = null) {
    super(db, dataKey);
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
    if (!connCols.some((col) => col.name === 'voiceReplies')) {
      this.db
        .exec(`ALTER TABLE whatsapp_connections ADD COLUMN voiceReplies TEXT NOT NULL DEFAULT 'auto';
        ALTER TABLE whatsapp_connections ADD COLUMN followUps INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE whatsapp_connections ADD COLUMN linkedAt INTEGER;
        ALTER TABLE whatsapp_connections ADD COLUMN welcomedAt INTEGER;
        UPDATE whatsapp_connections SET linkedAt=createdAt, welcomedAt=updatedAt;`);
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
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_run ON whatsapp_messages(account, runId)',
    );
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_chat_dir_created ON whatsapp_messages(account, chatId, direction, createdAt)',
    );
  }

  getConnection(account: string): WhatsAppConnectionRow | null {
    const row = this.db
      .prepare('SELECT * FROM whatsapp_connections WHERE account=?')
      .get(account) as
      | (Omit<WhatsAppConnectionRow, 'followUps'> & { followUps: number })
      | undefined;
    return row ? { ...row, followUps: row.followUps !== 0 } : null;
  }

  listAutoConnectAccounts(): Array<{ account: string }> {
    return this.db
      .prepare(
        "SELECT c.account FROM whatsapp_connections c WHERE (c.status IN ('connected','connecting','reconnecting') OR (c.status='error' AND c.lastError NOT LIKE 'Another session replaced%')) AND EXISTS (SELECT 1 FROM whatsapp_auth_state a WHERE a.account=c.account AND a.key='creds')",
      )
      .all() as Array<{ account: string }>;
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
      voiceReplies: patch.voiceReplies ?? existing?.voiceReplies ?? 'auto',
      followUps: patch.followUps ?? existing?.followUps ?? true,
      linkedAt: patch.linkedAt !== undefined ? patch.linkedAt : (existing?.linkedAt ?? null),
      welcomedAt:
        patch.welcomedAt !== undefined ? patch.welcomedAt : (existing?.welcomedAt ?? null),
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
          account, ownerPhone, botPhone, botJid, defaultBotId, voiceReplies, followUps, linkedAt, welcomedAt, status, lastError, lastConnectedAt, lastMessageAt, createdAt, updatedAt
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(account) DO UPDATE SET
          ownerPhone=excluded.ownerPhone,
          botPhone=excluded.botPhone,
          botJid=excluded.botJid,
          defaultBotId=excluded.defaultBotId,
          voiceReplies=excluded.voiceReplies,
          followUps=excluded.followUps,
          linkedAt=excluded.linkedAt,
          welcomedAt=excluded.welcomedAt,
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
        next.voiceReplies,
        next.followUps ? 1 : 0,
        next.linkedAt,
        next.welcomedAt,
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

  latestOutboundBot(account: string): { botId: string; createdAt: number } | null {
    const row = this.db
      .prepare(
        "SELECT botId, createdAt FROM whatsapp_messages WHERE account=? AND direction='outbound' AND botId IS NOT NULL ORDER BY createdAt DESC, rowid DESC LIMIT 1",
      )
      .get(account) as { botId: string; createdAt: number } | undefined;
    return row ?? null;
  }

  messagesSince(account: string, waMessageId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM whatsapp_messages WHERE account=? AND direction='inbound'
         AND rowid > (SELECT MAX(rowid) FROM whatsapp_messages WHERE account=? AND waMessageId=?)`,
      )
      .get(account, account, waMessageId) as { count: number };
    return Number(row.count);
  }

  latestBotId(account: string): string | null {
    const row = this.db
      .prepare(
        'SELECT botId FROM whatsapp_messages WHERE account=? AND botId IS NOT NULL ORDER BY createdAt DESC LIMIT 1',
      )
      .get(account) as { botId: string } | undefined;
    return row?.botId ?? null;
  }

  hasOutboundForRun(account: string, runId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 AS found FROM whatsapp_messages WHERE account=? AND runId=? AND direction='outbound' LIMIT 1",
        )
        .get(account, runId),
    );
  }

  lastOutboundAt(account: string): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(createdAt),0) AS at FROM whatsapp_messages WHERE account=? AND direction='outbound'",
      )
      .get(account) as { at: number };
    return Number(row.at);
  }

  lastBotMessageAt(account: string): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(createdAt),0) AS at FROM whatsapp_messages WHERE account=? AND direction='outbound' AND botId IS NOT NULL",
      )
      .get(account) as { at: number };
    return Number(row.at);
  }

  lastOutboundForRun(account: string, runId: string): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(createdAt),0) AS at FROM whatsapp_messages WHERE account=? AND runId=? AND direction='outbound'",
      )
      .get(account, runId) as { at: number };
    return Number(row.at);
  }

  toolMarksOf(account: string, runId: string): string[] {
    const prefix = `${runId}${TOOL_MARK}`;
    return (
      this.db
        .prepare(
          "SELECT DISTINCT runId FROM whatsapp_messages WHERE account=? AND direction='outbound' AND runId>=? AND runId<?",
        )
        .all(account, prefix, `${prefix}~`) as Array<{ runId: string }>
    ).map((row) => row.runId);
  }

  saidAfterAsk(account: string, askKey: string): boolean {
    return Boolean(
      this.db
        .prepare(
          `SELECT 1 AS found FROM whatsapp_messages
           WHERE account=? AND direction='outbound'
             AND rowid > (
               SELECT COALESCE(MAX(message.rowid),0) FROM whatsapp_messages message
               JOIN whatsapp_asks ask ON ask.account=message.account AND ask.waMessageId=message.waMessageId
               WHERE ask.account=? AND ask.askKey=?
             )
           LIMIT 1`,
        )
        .get(account, account, askKey),
    );
  }

  pruneMessages(cutoffMs: number): number {
    this.db.prepare('DELETE FROM whatsapp_asks WHERE createdAt < ?').run(cutoffMs);
    this.db.prepare('DELETE FROM whatsapp_turns WHERE updatedAt < ?').run(cutoffMs);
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
