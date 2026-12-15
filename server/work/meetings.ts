import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MeetingRecordValue, MeetingStatusValue } from '../../contracts/index.ts';

type MeetingRow = {
  id: string;
  account: string;
  botId: string;
  botName: string;
  chatId: string;
  title: string;
  durationSec: number;
  status: MeetingStatusValue;
  transcript: string;
  summary: string | null;
  error: string | null;
  operationId: string | null;
  createdAt: number;
  completedAt: number | null;
};

const toRecord = (row: MeetingRow): MeetingRecordValue => ({
  id: row.id,
  botId: row.botId,
  botName: row.botName,
  chatId: row.chatId,
  title: row.title,
  durationSec: row.durationSec,
  status: row.status,
  transcript: row.transcript,
  summary: row.summary,
  error: row.error,
  createdAt: row.createdAt,
  completedAt: row.completedAt,
});

export function buildMeetingPrompt(input: {
  title: string;
  durationSec: number;
  transcript: string;
}): string {
  const mins = input.durationSec > 0 ? Math.max(1, Math.round(input.durationSec / 60)) : null;
  const header = mins
    ? `Meeting notes capture: "${input.title}" (${mins} min)`
    : `Meeting notes capture: "${input.title}"`;
  return [
    header,
    'Please extract structured notes from this meeting transcript:',
    '1. **Summary** (2-4 crisp bullet points of what mattered)',
    '2. **Decisions** (explicit decisions made, if any)',
    '3. **Action items** (concrete next steps with owners and deadlines if stated)',
    '4. **Follow-ups** (anything you can help draft, schedule, or track next)',
    '',
    'Transcript:',
    input.transcript,
  ].join('\n');
}

export class Meetings {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor({ db, now = Date.now }: { db: DatabaseSync; now?: () => number }) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      botId TEXT NOT NULL,
      botName TEXT NOT NULL,
      chatId TEXT NOT NULL,
      title TEXT NOT NULL,
      durationSec INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('processing','ready','failed')),
      transcript TEXT NOT NULL,
      summary TEXT,
      error TEXT,
      operationId TEXT,
      createdAt INTEGER NOT NULL,
      completedAt INTEGER,
      UNIQUE (account, operationId)
    );
    CREATE INDEX IF NOT EXISTS meetings_account_created ON meetings(account, createdAt DESC);`);
    const hasBots = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bots'")
      .get();
    if (hasBots) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS meetings_bot_delete AFTER DELETE ON bots
        BEGIN DELETE FROM meetings WHERE botId=OLD.id; END;`);
    }
  }

  create(input: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    title: string;
    durationSec: number;
    transcript: string;
    operationId: string;
  }): { meeting: MeetingRecordValue; replayed: boolean } {
    const existing = this.db
      .prepare('SELECT * FROM meetings WHERE account=? AND operationId=?')
      .get(input.account, input.operationId) as MeetingRow | undefined;
    if (existing) return { meeting: toRecord(existing), replayed: true };
    const id = randomUUID();
    const createdAt = this.now();
    this.db
      .prepare(
        `INSERT INTO meetings (id, account, botId, botName, chatId, title, durationSec, status, transcript, summary, error, operationId, createdAt, completedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', ?, NULL, NULL, ?, ?, NULL)`,
      )
      .run(
        id,
        input.account,
        input.botId,
        input.botName,
        input.chatId,
        input.title,
        Math.max(0, Math.floor(input.durationSec)),
        input.transcript,
        input.operationId,
        createdAt,
      );
    return { meeting: this.read(input.account, id)!, replayed: false };
  }

  read(account: string, id: string): MeetingRecordValue | null {
    const row = this.db
      .prepare('SELECT * FROM meetings WHERE id=? AND account=?')
      .get(id, account) as MeetingRow | undefined;
    return row ? toRecord(row) : null;
  }

  list(account: string, botId?: string | null, limit = 30): MeetingRecordValue[] {
    const bounded = Math.max(1, Math.min(100, limit));
    const rows = (
      botId
        ? this.db
            .prepare(
              'SELECT * FROM meetings WHERE account=? AND botId=? ORDER BY createdAt DESC LIMIT ?',
            )
            .all(account, botId, bounded)
        : this.db
            .prepare('SELECT * FROM meetings WHERE account=? ORDER BY createdAt DESC LIMIT ?')
            .all(account, bounded)
    ) as MeetingRow[];
    return rows.map(toRecord);
  }

  markReady(account: string, id: string, summary: string | null) {
    this.db
      .prepare(
        "UPDATE meetings SET status='ready', summary=?, error=NULL, completedAt=? WHERE id=? AND account=?",
      )
      .run(summary, this.now(), id, account);
  }

  markFailed(account: string, id: string, error: string) {
    this.db
      .prepare(
        "UPDATE meetings SET status='failed', error=?, completedAt=? WHERE id=? AND account=?",
      )
      .run(error.slice(0, 400), this.now(), id, account);
  }

  remove(account: string, id: string): boolean {
    return (
      this.db.prepare('DELETE FROM meetings WHERE id=? AND account=?').run(id, account).changes ===
      1
    );
  }
}
