import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { normalizePrivateRange } from '../../workers/protocol/computer-egress.ts';

const DAY_MS = 86_400_000;
export const PRIVATE_RANGE_MAX_DAYS = 30;

export type PrivateRange = { cidr: string; reason: string; expiresAt: number };
export type PrivateRangeInput = {
  botId: string;
  cidr: unknown;
  reason: unknown;
  expiresAt: number;
  account: string;
};

export class PrivateRanges {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS computer_private_ranges (id TEXT PRIMARY KEY, botId TEXT NOT NULL, cidr TEXT NOT NULL, reason TEXT NOT NULL,
        expiresAt INTEGER NOT NULL, createdBy TEXT NOT NULL, createdAt INTEGER NOT NULL, removedAt INTEGER);
      CREATE INDEX IF NOT EXISTS computer_private_ranges_bot ON computer_private_ranges(botId, removedAt, expiresAt);`);
  }

  live(botId: string): PrivateRange | null {
    const row = this.db
      .prepare(`SELECT cidr,reason,expiresAt FROM computer_private_ranges
      WHERE botId=? AND removedAt IS NULL AND expiresAt>? ORDER BY createdAt DESC LIMIT 1`)
      .get(botId, this.now()) as PrivateRange | undefined;
    return row ? { cidr: row.cidr, reason: row.reason, expiresAt: row.expiresAt } : null;
  }

  liveOf(botIds: string[]): Map<string, PrivateRange> {
    if (!botIds.length) return new Map();
    return new Map(
      (
        this.db
          .prepare(`SELECT b.value AS botId,r.cidr,r.reason,r.expiresAt FROM json_each(?1) b
      JOIN computer_private_ranges r ON r.rowid=(SELECT rowid FROM computer_private_ranges
      WHERE botId=b.value AND removedAt IS NULL AND expiresAt>?2 ORDER BY createdAt DESC LIMIT 1)`)
          .all(JSON.stringify(botIds), this.now()) as (PrivateRange & { botId: string })[]
      ).map((row) => [row.botId, { cidr: row.cidr, reason: row.reason, expiresAt: row.expiresAt }]),
    );
  }

  set({ botId, cidr, reason, expiresAt, account }: PrivateRangeInput): PrivateRange | null {
    let range: string;
    try {
      range = normalizePrivateRange(cidr);
    } catch {
      throw new Error(
        'Enter one private range such as 192.168.1.0/24: inside 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 or 100.64.0.0/10, and no wider than /16.',
      );
    }
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (!why || why.length > 200 || /[\0-\x1f\x7f]/.test(why))
      throw new Error('Say in a few words why this bot needs the range (200 characters at most).');
    const now = this.now();
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now)
      throw new Error('Choose an end date in the future.');
    if (expiresAt > now + PRIVATE_RANGE_MAX_DAYS * DAY_MS)
      throw new Error(`A private range can stay open for ${PRIVATE_RANGE_MAX_DAYS} days at most.`);
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'UPDATE computer_private_ranges SET removedAt=? WHERE botId=? AND removedAt IS NULL',
        )
        .run(now, botId);
      this.db
        .prepare(
          'INSERT INTO computer_private_ranges(id,botId,cidr,reason,expiresAt,createdBy,createdAt,removedAt) VALUES (?,?,?,?,?,?,?,NULL)',
        )
        .run(randomUUID(), botId, range, why, expiresAt, account, now);
      if (own) this.db.exec('COMMIT');
    } catch (error) {
      if (own) this.db.exec('ROLLBACK');
      throw error;
    }
    return this.live(botId);
  }

  remove({ botId }: { botId: string }): null {
    this.db
      .prepare('UPDATE computer_private_ranges SET removedAt=? WHERE botId=? AND removedAt IS NULL')
      .run(this.now(), botId);
    return null;
  }
}
