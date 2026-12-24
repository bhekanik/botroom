import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { app as findApp, type AppId } from './catalog.ts';

export type ReconnectEvent = 'reconnected' | 'withdrawn';
export const RECONNECT_REQUEST_EDGES = Object.freeze({
  pending: Object.freeze({ reconnected: 'answered', withdrawn: 'withdrawn' }),
  answered: Object.freeze({}),
  withdrawn: Object.freeze({}),
});
export type ReconnectStatus = keyof typeof RECONNECT_REQUEST_EDGES;
export type ReconnectRequest = {
  id: string;
  account: string;
  connectionId: string;
  chatId: string;
  title: string;
  status: ReconnectStatus;
  created: number;
};
export type Connection = {
  id: string;
  owner: string;
  toolkit: AppId;
  label: string;
  state: string;
};
export type ReconnectSubject = { id: string; owner: string; title: string };
export type ReconnectPlace = (account: string, chatId: string | null) => string | null;
type Options = {
  db: DatabaseSync;
  table: 'app_reconnect_requests' | 'subscription_reconnect_requests';
  place?: ReconnectPlace | undefined;
  changed?: (() => void) | undefined;
  now: () => number;
};

export class ReconnectRequests {
  private readonly options: Options;
  constructor(options: Options) {
    this.options = options;
    const { table } = options;
    options.db.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, account TEXT NOT NULL, connectionId TEXT NOT NULL,
        chatId TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, settled INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS ${table}_open ON ${table}(connectionId) WHERE status='pending';
    `);
  }
  follow(row: Connection, next: string, chatId: string | null) {
    if (next === 'needs_reconnect') this.raise(row, chatId);
    else this.settle(row.id, next === 'ready' ? 'reconnected' : 'withdrawn');
  }
  reconcile(rows: readonly Connection[]) {
    const state = new Map(rows.map((row) => [row.id, row.state]));
    for (const request of this.open())
      if (state.get(request.connectionId) !== 'needs_reconnect')
        this.settle(
          request.connectionId,
          state.get(request.connectionId) === 'ready' ? 'reconnected' : 'withdrawn',
        );
    for (const row of rows) if (row.state === 'needs_reconnect') this.raise(row, null);
  }
  raise(row: Omit<Connection, 'state'>, chatId: string | null): boolean {
    return this.ask(
      {
        id: row.id,
        owner: row.owner,
        title: `Sign in again to ${findApp(row.toolkit)?.name ?? 'an app'}${row.label ? ` (${row.label})` : ''}`,
      },
      chatId,
    );
  }
  ask(subject: ReconnectSubject, chatId: string | null): boolean {
    const { db, table, place } = this.options;
    if (
      db.prepare(`SELECT 1 FROM ${table} WHERE connectionId=? AND status='pending'`).get(subject.id)
    )
      return false;
    const where = place?.(subject.owner, chatId) ?? null;
    if (!where) return false;
    const raised =
      db
        .prepare(
          `INSERT OR IGNORE INTO ${table} (id,account,connectionId,chatId,title,status,created) VALUES (?,?,?,?,?,'pending',?)`,
        )
        .run(randomUUID(), subject.owner, subject.id, where, subject.title, this.options.now())
        .changes === 1;
    if (raised) this.changed();
    return raised;
  }
  settle(connectionId: string, event: ReconnectEvent): boolean {
    const settled =
      this.options.db
        .prepare(
          `UPDATE ${this.options.table} SET status=?,settled=? WHERE connectionId=? AND status='pending'`,
        )
        .run(RECONNECT_REQUEST_EDGES.pending[event], this.options.now(), connectionId).changes > 0;
    if (settled) this.changed();
    return settled;
  }
  open(): ReconnectRequest[] {
    return this.options.db
      .prepare(`SELECT * FROM ${this.options.table} WHERE status='pending' ORDER BY created, rowid`)
      .all() as ReconnectRequest[];
  }
  private changed() {
    try {
      this.options.changed?.();
    } catch {}
  }
}
