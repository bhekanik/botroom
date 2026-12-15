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
export type ReconnectPlace = (account: string, chatId: string | null) => string | null;
type Options = {
  db: DatabaseSync;
  place?: ReconnectPlace | undefined;
  changed?: (() => void) | undefined;
  now: () => number;
};

export class ReconnectRequests {
  private readonly options: Options;
  constructor(options: Options) {
    this.options = options;
    options.db.exec(`
      CREATE TABLE IF NOT EXISTS app_reconnect_requests (id TEXT PRIMARY KEY, account TEXT NOT NULL, connectionId TEXT NOT NULL,
        chatId TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, settled INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS app_reconnect_requests_open ON app_reconnect_requests(connectionId) WHERE status='pending';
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
    const { db, place } = this.options;
    if (
      db
        .prepare("SELECT 1 FROM app_reconnect_requests WHERE connectionId=? AND status='pending'")
        .get(row.id)
    )
      return false;
    const where = place?.(row.owner, chatId) ?? null;
    if (!where) return false;
    const name = findApp(row.toolkit)?.name ?? 'an app';
    const raised =
      db
        .prepare(
          "INSERT OR IGNORE INTO app_reconnect_requests (id,account,connectionId,chatId,title,status,created) VALUES (?,?,?,?,?,'pending',?)",
        )
        .run(
          randomUUID(),
          row.owner,
          row.id,
          where,
          `Sign in again to ${name}${row.label ? ` (${row.label})` : ''}`,
          this.options.now(),
        ).changes === 1;
    if (raised) this.changed();
    return raised;
  }
  settle(connectionId: string, event: ReconnectEvent): boolean {
    const settled =
      this.options.db
        .prepare(
          "UPDATE app_reconnect_requests SET status=?,settled=? WHERE connectionId=? AND status='pending'",
        )
        .run(RECONNECT_REQUEST_EDGES.pending[event], this.options.now(), connectionId).changes > 0;
    if (settled) this.changed();
    return settled;
  }
  open(): ReconnectRequest[] {
    return this.options.db
      .prepare(
        "SELECT * FROM app_reconnect_requests WHERE status='pending' ORDER BY created, rowid",
      )
      .all() as ReconnectRequest[];
  }
  private changed() {
    try {
      this.options.changed?.();
    } catch {}
  }
}
