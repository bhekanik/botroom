import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Continuations, ExternalOutcome } from './continuations.ts';
import type { Clock, Timestamp } from './units.ts';

const WINDOW_MS = 7 * 24 * 60 * 60_000;

export type BlockedRequestRow = {
  id: string;
  chatId: string;
  rootRunId: string;
  account: string;
  scope: string;
  target: string;
  blockedAt: Timestamp;
};
export type BlockTarget =
  | { kind: 'computer'; operation: string; jobId: string }
  | { kind: 'search-key'; operation: 'web_search'; provider: string }
  | { kind: 'connector'; operation: string; workerId: string; email: string; service: string };
type ClearedTarget =
  | { kind: 'computer'; jobId: string | undefined }
  | { kind: 'connector'; workerId: string; email: string; service: string };
type BlockedRun = { id: string; rootRunId: string } | null | undefined;
export type BlockedWaitVerdict = 'gone' | 'expired' | 'open' | 'superseded';
export type BlockedDeliveryRefusal =
  | 'missing'
  | 'other_chat'
  | 'not_submitting'
  | 'expired'
  | 'other_root';
type BlockedRequestsOptions = {
  capture: (
    chatId: string,
    run: BlockedRun,
    target: BlockTarget,
  ) => { account: string; scope: string } | null | undefined;
  current: (row: BlockedRequestRow) => boolean;
  ready: (target: BlockTarget, row: BlockedRequestRow) => boolean;
  now?: Clock;
};

export function blockedWaitVerdict({
  row,
  now,
  current,
}: {
  row: BlockedRequestRow | null | undefined;
  now: Timestamp;
  current: (row: BlockedRequestRow) => boolean;
}): BlockedWaitVerdict {
  if (!row) return 'gone';
  if (row.blockedAt + WINDOW_MS <= now) return 'expired';
  return current(row) ? 'open' : 'superseded';
}

export function blockedDeliveryRefusal({
  row,
  chatId,
  delivery,
  now,
  parentRootRunId,
}: {
  row: Pick<BlockedRequestRow, 'chatId' | 'rootRunId'> | null | undefined;
  chatId: string;
  delivery: { status: string; deadline: Timestamp } | null | undefined;
  now: Timestamp;
  parentRootRunId: string | undefined;
}): BlockedDeliveryRefusal | null {
  if (!row) return 'missing';
  if (row.chatId !== chatId) return 'other_chat';
  if (delivery?.status !== 'submitting') return 'not_submitting';
  if (delivery.deadline <= now) return 'expired';
  return parentRootRunId === row.rootRunId ? null : 'other_root';
}

export class BlockedRequests {
  declare store: { db: DatabaseSync };
  declare continuations: Pick<Continuations, 'watchExternal' | 'cancelExternal'>;
  declare capture: BlockedRequestsOptions['capture'];
  declare current: BlockedRequestsOptions['current'];
  declare ready: BlockedRequestsOptions['ready'];
  declare now: Clock;
  constructor(
    store: { db: DatabaseSync },
    continuations: Pick<Continuations, 'watchExternal' | 'cancelExternal'>,
    { capture, current, ready, now = Date.now }: BlockedRequestsOptions,
  ) {
    Object.assign(this, { store, continuations, capture, current, ready, now });
    store.db.exec(`CREATE TABLE IF NOT EXISTS blocked_requests (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT NOT NULL,
      account TEXT NOT NULL, scope TEXT NOT NULL, target TEXT NOT NULL, blockedAt INTEGER NOT NULL
    )`);
    store.db.exec(
      'CREATE INDEX IF NOT EXISTS blocked_requests_root ON blocked_requests(rootRunId)',
    );
  }

  watch(chatId: string, run: BlockedRun, target: BlockTarget): string | null {
    const context = this.capture(chatId, run, target);
    if (!context) return null;
    const serialized = JSON.stringify(target);
    const id = createHash('sha256')
      .update(JSON.stringify([run!.id, serialized]))
      .digest('hex');
    const db = this.store.db,
      own = !db.isTransaction;
    if (own) db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR IGNORE INTO blocked_requests VALUES (?,?,?,?,?,?,?)').run(
        id,
        chatId,
        run!.rootRunId,
        context.account,
        context.scope,
        serialized,
        this.now(),
      );
      const row = this.row(id) as BlockedRequestRow;
      this.continuations.watchExternal('blocked', id, chatId, {
        rootRunId: row.rootRunId,
        deadline: row.blockedAt + WINDOW_MS,
      });
      if (own) db.exec('COMMIT');
    } catch (error) {
      if (own) db.exec('ROLLBACK');
      throw error;
    }
    return id;
  }

  row(id: string): BlockedRequestRow | undefined {
    return this.store.db.prepare('SELECT * FROM blocked_requests WHERE id=?').get(id) as
      | BlockedRequestRow
      | undefined;
  }

  satisfied(rootRunId: string, target: ClearedTarget): void {
    for (const row of this.store.db
      .prepare('SELECT id,target FROM blocked_requests WHERE rootRunId=?')
      .all(rootRunId) as Pick<BlockedRequestRow, 'id' | 'target'>[]) {
      const prior = JSON.parse(row.target);
      if (
        prior.kind === target.kind &&
        (target.kind === 'computer'
          ? prior.jobId === target.jobId
          : prior.workerId === target.workerId &&
            prior.email === target.email &&
            prior.service === target.service)
      )
        this.continuations.cancelExternal('blocked', row.id);
    }
  }

  resolve(id: string): ExternalOutcome {
    const row = this.row(id);
    if (
      blockedWaitVerdict({ row, now: this.now(), current: (row) => this.current(row) }) !== 'open'
    ) {
      this.continuations.cancelExternal('blocked', id);
      return { settled: false };
    }
    const target = JSON.parse((row as BlockedRequestRow).target);
    return {
      settled: this.ready(target, row as BlockedRequestRow),
      result: { reason: target.kind, status: 'cleared' },
    };
  }

  assertDelivery(
    id: string,
    chatId: string,
    parentRun: { rootRunId?: string } | null | undefined,
  ): void {
    const row = this.row(id);
    const delivery = this.store.db
      .prepare("SELECT * FROM action_continuations WHERE kind='blocked' AND referenceId=?")
      .get(id) as { status: string; deadline: Timestamp } | undefined;
    if (
      blockedDeliveryRefusal({
        row,
        chatId,
        delivery,
        now: this.now(),
        parentRootRunId: parentRun?.rootRunId,
      }) ||
      !this.resolve(id).settled
    )
      throw new Error('The original blocked request is no longer eligible.');
  }
}
