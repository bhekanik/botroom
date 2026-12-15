import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock, Timestamp } from '../units.ts';

export const STANDING_LIMITS = Object.freeze({
  perWake: 20,
  undoDays: 30,
  listMax: 100,
});
export type StandingLimits = typeof STANDING_LIMITS;

export type StandingRecord = {
  id: string;
  watchId: string;
  wakeKey: string;
  runId: string | null;
  botId: string;
  chatId: string;
  account: string;
  tool: string;
  targetRef: string;
  words: string;
  connectionId: string;
  undoJson: string;
  undoneAt: Timestamp | null;
  created: Timestamp;
};
export type NewStandingRecord = Omit<StandingRecord, 'id' | 'undoneAt' | 'created'>;

export class StandingActions {
  declare readonly db: DatabaseSync;
  declare readonly now: Clock;
  declare readonly limits: StandingLimits;
  constructor(
    db: DatabaseSync,
    { now = Date.now, limits = {} }: { now?: Clock; limits?: Partial<StandingLimits> } = {},
  ) {
    this.db = db;
    this.now = now;
    this.limits = { ...STANDING_LIMITS, ...limits };
    db.exec(`CREATE TABLE IF NOT EXISTS standing_actions(
      id TEXT PRIMARY KEY, watchId TEXT NOT NULL, wakeKey TEXT NOT NULL, runId TEXT,
      botId TEXT NOT NULL, chatId TEXT NOT NULL, account TEXT NOT NULL, tool TEXT NOT NULL,
      targetRef TEXT NOT NULL, words TEXT NOT NULL, connectionId TEXT NOT NULL,
      undoJson TEXT NOT NULL, undoneAt INTEGER, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS standing_actions_account ON standing_actions(account, created);
    CREATE INDEX IF NOT EXISTS standing_actions_wake ON standing_actions(watchId, wakeKey);`);
  }

  record(row: NewStandingRecord): StandingRecord {
    const id = randomUUID();
    const created = this.now();
    this.db
      .prepare(
        `INSERT INTO standing_actions(id,watchId,wakeKey,runId,botId,chatId,account,tool,targetRef,words,connectionId,undoJson,created)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        row.watchId,
        row.wakeKey,
        row.runId,
        row.botId,
        row.chatId,
        row.account,
        row.tool,
        row.targetRef,
        row.words,
        row.connectionId,
        row.undoJson,
        created,
      );
    return { ...row, id, undoneAt: null, created };
  }

  get(id: string): StandingRecord | null {
    return (
      (this.db.prepare('SELECT * FROM standing_actions WHERE id=?').get(id) as
        | StandingRecord
        | undefined) ?? null
    );
  }

  inWake(watchId: string, wakeKey: string): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM standing_actions WHERE watchId=? AND wakeKey=?')
        .get(watchId, wakeKey) as { n: number }
    ).n;
  }

  forAccount(account: string, limit = this.limits.listMax): StandingRecord[] {
    return this.db
      .prepare('SELECT * FROM standing_actions WHERE account=? ORDER BY created DESC, id LIMIT ?')
      .all(account, limit) as StandingRecord[];
  }

  undoable(record: StandingRecord): boolean {
    return (
      record.undoneAt === null && record.created > this.now() - this.limits.undoDays * 86_400_000
    );
  }

  claimUndo(id: string, account: string): StandingRecord | null {
    const record = this.get(id);
    if (!record || record.account !== account || !this.undoable(record)) return null;
    const changed = this.db
      .prepare('UPDATE standing_actions SET undoneAt=? WHERE id=? AND undoneAt IS NULL')
      .run(this.now(), id).changes;
    return changed ? record : null;
  }

  releaseUndo(id: string): void {
    this.db.prepare('UPDATE standing_actions SET undoneAt=NULL WHERE id=?').run(id);
  }
}

export type StandingGrant = {
  watchId: string;
  account: string;
  botId: string;
  wakeKey: string;
  mailboxId: string | null;
  tools: readonly string[];
};

export class StandingGrants {
  private readonly open = new Map<string, StandingGrant>();

  begin(chatId: string, grant: StandingGrant): void {
    this.open.set(chatId, grant);
  }

  end(chatId: string): void {
    this.open.delete(chatId);
  }

  forChat(chatId: string): StandingGrant | null {
    return this.open.get(chatId) ?? null;
  }

  toolsFor(chatId: string): readonly string[] {
    return this.open.get(chatId)?.tools ?? [];
  }
}
