import type { DatabaseSync } from 'node:sqlite';
import type { Clock, Timestamp } from './units.ts';

export const GOAL_RAISE_MICROS = 5_000_000;

export type MandateEndReason = 'done' | 'expired' | 'stopped' | 'declined' | 'replaced';
export type Mandate = {
  workItemId: string;
  rootRunId: string;
  chatId: string;
  botId: string;
  account: string;
  cardId: string;
  spendLimitMicros: number;
  endsAt: Timestamp;
  approvedAt: Timestamp;
  endedAt: Timestamp | null;
  endReason: MandateEndReason | null;
  limitNoticeAt: Timestamp | null;
};
export type GoalState = 'working' | 'limit' | 'ended';
export type MandateEvent = 'create' | 'spend_limit' | 'note_limit' | 'raise' | 'end';
export const MANDATE_TRANSITIONS: Readonly<
  Record<GoalState, Readonly<Partial<Record<MandateEvent, GoalState>>>>
> = Object.freeze({
  working: Object.freeze({
    create: 'working',
    spend_limit: 'limit',
    raise: 'working',
    end: 'ended',
  }),
  limit: Object.freeze({ create: 'working', note_limit: 'limit', raise: 'working', end: 'ended' }),
  ended: Object.freeze({ create: 'working' }),
});
export function mandateState(
  mandate: Pick<Mandate, 'endedAt' | 'spendLimitMicros'>,
  spentMicros: number,
): GoalState {
  return mandate.endedAt !== null
    ? 'ended'
    : spentMicros >= mandate.spendLimitMicros
      ? 'limit'
      : 'working';
}
export function nextMandateState(from: GoalState, event: MandateEvent): GoalState | null {
  return MANDATE_TRANSITIONS[from][event] ?? null;
}
export type GoalView = {
  workItemId: string;
  state: GoalState;
  spentMicros: number;
  spendLimitMicros: number;
  endsAt: Timestamp;
  endReason: MandateEndReason | null;
  cardId: string;
};
export type MandateInput = Pick<
  Mandate,
  | 'workItemId'
  | 'rootRunId'
  | 'chatId'
  | 'botId'
  | 'account'
  | 'cardId'
  | 'spendLimitMicros'
  | 'endsAt'
>;

const CLOSED = new Set(['done', 'cancelled']);

export class Mandates {
  declare db: DatabaseSync;
  declare now: Clock;
  declare endTask: (rootRunId: string) => void;

  constructor(
    db: DatabaseSync,
    {
      now = Date.now,
      endTask = () => {},
    }: { now?: Clock; endTask?: (rootRunId: string) => void } = {},
  ) {
    this.db = db;
    this.now = now;
    this.endTask = endTask;
    db.exec(`CREATE TABLE IF NOT EXISTS work_mandates (
      workItemId TEXT PRIMARY KEY, rootRunId TEXT NOT NULL, chatId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL, cardId TEXT NOT NULL,
      spendLimitMicros INTEGER NOT NULL, endsAt INTEGER NOT NULL, approvedAt INTEGER NOT NULL, endedAt INTEGER, endReason TEXT, limitNoticeAt INTEGER
    );
    CREATE INDEX IF NOT EXISTS work_mandates_root ON work_mandates(rootRunId) WHERE endedAt IS NULL;`);
  }

  create(input: MandateInput): Mandate {
    const previous = this.live(input.workItemId);
    this.db
      .prepare(`INSERT INTO work_mandates (workItemId,rootRunId,chatId,botId,account,cardId,spendLimitMicros,endsAt,approvedAt,endedAt,endReason,limitNoticeAt)
      VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)
      ON CONFLICT(workItemId) DO UPDATE SET rootRunId=excluded.rootRunId, chatId=excluded.chatId, botId=excluded.botId, account=excluded.account,
        cardId=excluded.cardId, spendLimitMicros=excluded.spendLimitMicros, endsAt=excluded.endsAt, approvedAt=excluded.approvedAt,
        endedAt=NULL, endReason=NULL, limitNoticeAt=NULL`)
      .run(
        input.workItemId,
        input.rootRunId,
        input.chatId,
        input.botId,
        input.account,
        input.cardId,
        input.spendLimitMicros,
        input.endsAt,
        this.now(),
      );
    if (previous && previous.rootRunId !== input.rootRunId && !this.liveRoot(previous.rootRunId))
      this.endTask(previous.rootRunId);
    return this.get(input.workItemId)!;
  }

  get(workItemId: unknown): Mandate | null {
    return typeof workItemId === 'string'
      ? ((this.db.prepare('SELECT * FROM work_mandates WHERE workItemId=?').get(workItemId) as
          | Mandate
          | undefined) ?? null)
      : null;
  }
  forRoot(rootRunId: string): Mandate[] {
    return this.db
      .prepare('SELECT * FROM work_mandates WHERE rootRunId=?')
      .all(rootRunId) as Mandate[];
  }

  live(workItemId: unknown): Mandate | null {
    const mandate = this.get(workItemId);
    return mandate && mandate.endedAt === null ? mandate : null;
  }

  liveRoot(rootRunId: unknown): boolean {
    return (
      typeof rootRunId === 'string' &&
      !!this.db
        .prepare('SELECT 1 FROM work_mandates WHERE rootRunId=? AND endedAt IS NULL')
        .get(rootRunId)
    );
  }

  spent(mandate: Pick<Mandate, 'rootRunId' | 'approvedAt'>): number {
    if (
      !this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cost_events'")
        .get()
    )
      return 0;
    return (
      this.db
        .prepare(`SELECT COALESCE(SUM(amountMicros),0) AS spent FROM cost_events
      WHERE at>=? AND runId IN (SELECT id FROM runs WHERE rootRunId=?)`)
        .get(mandate.approvedAt, mandate.rootRunId) as { spent: number }
    ).spent;
  }

  overLimit(mandate: Mandate): boolean {
    return this.spent(mandate) >= mandate.spendLimitMicros;
  }

  view(workItemId: unknown): GoalView | null {
    const mandate = this.get(workItemId);
    if (!mandate) return null;
    const spentMicros = this.spent(mandate);
    const state = mandateState(mandate, spentMicros);
    return {
      workItemId: mandate.workItemId,
      state,
      spentMicros,
      spendLimitMicros: mandate.spendLimitMicros,
      endsAt: mandate.endsAt,
      endReason: mandate.endReason,
      cardId: mandate.cardId,
    };
  }

  end(workItemId: string, reason: MandateEndReason): Mandate | null {
    const current = this.get(workItemId);
    if (!current || !nextMandateState(mandateState(current, 0), 'end')) return null;
    const changed = this.db
      .prepare(
        'UPDATE work_mandates SET endedAt=?, endReason=? WHERE workItemId=? AND endedAt IS NULL',
      )
      .run(this.now(), reason, workItemId).changes;
    if (!changed) return null;
    const mandate = this.get(workItemId)!;
    if (!this.liveRoot(mandate.rootRunId)) this.endTask(mandate.rootRunId);
    return mandate;
  }

  raise(workItemId: string, account: string): Mandate {
    const mandate = this.live(workItemId);
    if (!mandate || mandate.account !== account || this.now() >= mandate.endsAt)
      throw new Error('This goal is not running, so there is no limit to raise.');
    const spent = this.spent(mandate);
    if (!nextMandateState(mandateState(mandate, spent), 'raise'))
      throw new Error('This goal is not running, so there is no limit to raise.');
    this.db
      .prepare(
        'UPDATE work_mandates SET spendLimitMicros=?, limitNoticeAt=NULL WHERE workItemId=? AND endedAt IS NULL',
      )
      .run(Math.max(mandate.spendLimitMicros, spent) + GOAL_RAISE_MICROS, workItemId);
    return this.get(workItemId)!;
  }

  noteLimit(workItemId: string): boolean {
    const mandate = this.live(workItemId);
    if (
      !mandate ||
      this.now() >= mandate.endsAt ||
      !nextMandateState(mandateState(mandate, this.spent(mandate)), 'note_limit')
    )
      return false;
    return (
      this.db
        .prepare(
          'UPDATE work_mandates SET limitNoticeAt=? WHERE workItemId=? AND endedAt IS NULL AND limitNoticeAt IS NULL',
        )
        .run(this.now(), workItemId).changes > 0
    );
  }

  sweep(statusOf: (workItemId: string) => string | null): Mandate[] {
    const ended: Mandate[] = [];
    for (const row of this.db
      .prepare('SELECT workItemId,endsAt FROM work_mandates WHERE endedAt IS NULL')
      .all() as Pick<Mandate, 'workItemId' | 'endsAt'>[]) {
      const status = statusOf(row.workItemId);
      const reason: MandateEndReason | null =
        status === null || CLOSED.has(status)
          ? 'done'
          : this.now() >= row.endsAt
            ? 'expired'
            : null;
      const mandate = reason ? this.end(row.workItemId, reason) : null;
      if (mandate) ended.push(mandate);
    }
    return ended;
  }
}
