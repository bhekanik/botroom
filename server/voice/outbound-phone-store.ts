import type { DatabaseSync } from 'node:sqlite';
import type {
  OutboundCallRecordValue,
  OutboundCallStatusValue,
  OutboundCallTurnValue,
  OutboundPhoneProviderIdValue,
} from '../../contracts/index.ts';
import { DEFAULT_DISCLOSURE_PREFIX } from './outbound-phone-rules.ts';

export type OutboundSettingsRow = {
  account: string;
  provider: string;
  phoneNumber: string | null;
  phoneNumberId: string | null;
  agentId: string | null;
  voiceId: string | null;
  transferNumber: string | null;
  disclosurePrefix: string;
  webhookSecret: string | null;
  updatedAt: number;
};

export type OutboundCallRow = {
  id: string;
  account: string;
  botId: string;
  botName: string;
  chatId: string;
  provider: string;
  providerCallId: string | null;
  toNumber: string;
  fromNumber: string | null;
  calleeName: string;
  goal: string;
  canCommit: number;
  status: string;
  durationSec: number;
  transcript: string;
  summary: string | null;
  error: string | null;
  listenUrl: string | null;
  controlUrl: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
};

export function providerId(raw: unknown): OutboundPhoneProviderIdValue {
  if (raw === 'vapi' || raw === 'twilio') return raw;
  return 'agentphone';
}

export function parseOutboundTranscript(raw: string): OutboundCallTurnValue[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OutboundCallTurnValue =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { speaker?: unknown }).speaker === 'string' &&
        typeof (item as { text?: unknown }).text === 'string',
    );
  } catch {
    return [];
  }
}

export function rowToOutboundCall(row: OutboundCallRow): OutboundCallRecordValue {
  const provider = providerId(row.provider);
  const status: OutboundCallStatusValue =
    row.status === 'in_progress' || row.status === 'completed' || row.status === 'failed'
      ? row.status
      : 'dialing';
  const active = status === 'dialing' || status === 'in_progress';
  return {
    id: row.id,
    botId: row.botId,
    botName: row.botName,
    chatId: row.chatId,
    provider,
    providerCallId: row.providerCallId,
    toNumber: row.toNumber,
    fromNumber: row.fromNumber,
    calleeName: row.calleeName,
    goal: row.goal,
    canCommit: row.canCommit === 1,
    status,
    durationSec: row.durationSec,
    transcript: parseOutboundTranscript(row.transcript),
    summary: row.summary,
    error: row.error,
    listenReady: active && !!row.listenUrl,
    takeoverReady: active && !!row.controlUrl,
    steerReady: active && !!row.controlUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  };
}

export function buildOutboundCallSummaryPrompt(call: OutboundCallRecordValue): string {
  const lines = [
    `Your outbound phone call to ${call.calleeName || call.toNumber} (${call.toNumber}) has ${call.status === 'completed' ? 'ended' : 'failed'}.`,
    `Goal: ${call.goal}`,
  ];
  if (call.durationSec > 0) lines.push(`Duration: ${call.durationSec}s`);
  if (call.error) lines.push(`Error: ${call.error}`);
  if (call.transcript.length) {
    lines.push('Transcript:', ...call.transcript.map((turn) => `${turn.speaker}: ${turn.text}`));
  } else {
    lines.push('No transcript turns were returned by the phone provider.');
  }
  lines.push(
    'Give your owner a concise update: what happened, any confirmed details (time, price, reference number, person spoken to), and whether any follow-up is needed.',
  );
  return lines.join('\n');
}

export class OutboundPhoneStore {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor(db: DatabaseSync, now: () => number) {
    this.db = db;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS outbound_phone_settings(
      account TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      phoneNumber TEXT,
      phoneNumberId TEXT,
      agentId TEXT,
      voiceId TEXT,
      transferNumber TEXT,
      disclosurePrefix TEXT NOT NULL,
      webhookSecret TEXT,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbound_calls(
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      botId TEXT NOT NULL,
      botName TEXT NOT NULL,
      chatId TEXT NOT NULL,
      provider TEXT NOT NULL,
      providerCallId TEXT,
      toNumber TEXT NOT NULL,
      fromNumber TEXT,
      calleeName TEXT NOT NULL,
      goal TEXT NOT NULL,
      canCommit INTEGER NOT NULL,
      status TEXT NOT NULL,
      durationSec INTEGER NOT NULL,
      transcript TEXT NOT NULL,
      summary TEXT,
      error TEXT,
      listenUrl TEXT,
      controlUrl TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      completedAt INTEGER
    );
    CREATE INDEX IF NOT EXISTS outbound_calls_account ON outbound_calls(account, createdAt DESC);
    CREATE INDEX IF NOT EXISTS outbound_calls_provider ON outbound_calls(provider, providerCallId);`);
    const cols = this.db.prepare('PRAGMA table_info(outbound_phone_settings)').all() as Array<{
      name: string;
    }>;
    const names = new Set(cols.map((col) => col.name));
    if (!names.has('phoneNumberId')) {
      this.db.exec('ALTER TABLE outbound_phone_settings ADD COLUMN phoneNumberId TEXT');
    }
    if (!names.has('voiceId')) {
      this.db.exec('ALTER TABLE outbound_phone_settings ADD COLUMN voiceId TEXT');
    }
  }

  settingsRow(account: string): OutboundSettingsRow | undefined {
    return this.db.prepare('SELECT * FROM outbound_phone_settings WHERE account=?').get(account) as
      | OutboundSettingsRow
      | undefined;
  }

  saveSettings(account: string, patch: Partial<OutboundSettingsRow>): OutboundSettingsRow {
    const existing = this.settingsRow(account);
    const next: OutboundSettingsRow = {
      account,
      provider: patch.provider ?? existing?.provider ?? 'agentphone',
      phoneNumber:
        patch.phoneNumber !== undefined ? patch.phoneNumber : (existing?.phoneNumber ?? null),
      phoneNumberId:
        patch.phoneNumberId !== undefined ? patch.phoneNumberId : (existing?.phoneNumberId ?? null),
      agentId: patch.agentId !== undefined ? patch.agentId : (existing?.agentId ?? null),
      voiceId: patch.voiceId !== undefined ? patch.voiceId : (existing?.voiceId ?? null),
      transferNumber:
        patch.transferNumber !== undefined
          ? patch.transferNumber
          : (existing?.transferNumber ?? null),
      disclosurePrefix:
        patch.disclosurePrefix !== undefined
          ? patch.disclosurePrefix
          : (existing?.disclosurePrefix ?? DEFAULT_DISCLOSURE_PREFIX),
      webhookSecret:
        patch.webhookSecret !== undefined ? patch.webhookSecret : (existing?.webhookSecret ?? null),
      updatedAt: this.now(),
    };
    this.db
      .prepare(
        `INSERT INTO outbound_phone_settings(account, provider, phoneNumber, phoneNumberId, agentId, voiceId, transferNumber, disclosurePrefix, webhookSecret, updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(account) DO UPDATE SET
           provider=excluded.provider,
           phoneNumber=excluded.phoneNumber,
           phoneNumberId=excluded.phoneNumberId,
           agentId=excluded.agentId,
           voiceId=excluded.voiceId,
           transferNumber=excluded.transferNumber,
           disclosurePrefix=excluded.disclosurePrefix,
           webhookSecret=excluded.webhookSecret,
           updatedAt=excluded.updatedAt`,
      )
      .run(
        next.account,
        next.provider,
        next.phoneNumber,
        next.phoneNumberId,
        next.agentId,
        next.voiceId,
        next.transferNumber,
        next.disclosurePrefix,
        next.webhookSecret,
        next.updatedAt,
      );
    return next;
  }

  listCalls(account: string, botId?: string | null): OutboundCallRow[] {
    return (
      botId
        ? this.db
            .prepare(
              'SELECT * FROM outbound_calls WHERE account=? AND botId=? ORDER BY createdAt DESC LIMIT 50',
            )
            .all(account, botId)
        : this.db
            .prepare(
              'SELECT * FROM outbound_calls WHERE account=? ORDER BY createdAt DESC LIMIT 50',
            )
            .all(account)
    ) as OutboundCallRow[];
  }

  getCallRow(account: string, callId: string): OutboundCallRow | undefined {
    return this.db
      .prepare('SELECT * FROM outbound_calls WHERE id=? AND account=?')
      .get(callId, account) as OutboundCallRow | undefined;
  }

  findByProviderCallId(
    provider: OutboundPhoneProviderIdValue,
    providerCallId: string,
  ): OutboundCallRow | undefined {
    return this.db
      .prepare('SELECT * FROM outbound_calls WHERE provider=? AND providerCallId=? LIMIT 1')
      .get(provider, providerCallId) as OutboundCallRow | undefined;
  }

  listActiveCalls(): OutboundCallRow[] {
    return this.db
      .prepare("SELECT * FROM outbound_calls WHERE status IN ('dialing','in_progress')")
      .all() as OutboundCallRow[];
  }

  insertCall(row: OutboundCallRow): void {
    this.db
      .prepare(
        `INSERT INTO outbound_calls(id, account, botId, botName, chatId, provider, providerCallId, toNumber, fromNumber, calleeName, goal, canCommit, status, durationSec, transcript, summary, error, listenUrl, controlUrl, createdAt, updatedAt, completedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        row.id,
        row.account,
        row.botId,
        row.botName,
        row.chatId,
        row.provider,
        row.providerCallId,
        row.toNumber,
        row.fromNumber,
        row.calleeName,
        row.goal,
        row.canCommit,
        row.status,
        row.durationSec,
        row.transcript,
        row.summary,
        row.error,
        row.listenUrl,
        row.controlUrl,
        row.createdAt,
        row.updatedAt,
        row.completedAt,
      );
  }

  updateCallSnapshot(
    id: string,
    patch: {
      status: OutboundCallStatusValue;
      fromNumber: string | null;
      durationSec: number;
      transcript: OutboundCallTurnValue[];
      error: string | null;
      listenUrl?: string | null;
      controlUrl?: string | null;
      updatedAt: number;
      completedAt: number | null;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE outbound_calls
         SET status=?, fromNumber=?, durationSec=?, transcript=?, error=?, listenUrl=COALESCE(?, listenUrl), controlUrl=COALESCE(?, controlUrl), updatedAt=?, completedAt=COALESCE(completedAt, ?)
         WHERE id=?`,
      )
      .run(
        patch.status,
        patch.fromNumber,
        patch.durationSec,
        JSON.stringify(patch.transcript),
        patch.error,
        patch.listenUrl ?? null,
        patch.controlUrl ?? null,
        patch.updatedAt,
        patch.completedAt,
        id,
      );
  }
}
