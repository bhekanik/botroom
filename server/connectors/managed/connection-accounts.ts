import { createHmac, randomUUID } from 'node:crypto';

import { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import { ManagedConnectionChange, ManagedConnections } from '../../../contracts/index.ts';
import { APPS, app as findApp, type App, type AppId } from './catalog.ts';
import type { AppBroker } from './composio.ts';
import { ConnectorUsage } from './usage.ts';
import { GOOGLE_ACCOUNT, legacyGoogle, type GoogleServiceName } from './google-account.ts';
import {
  Row,
  CONNECTION_EDGES,
  APP_WRITE_EDGES,
  failure,
  AT_CAP,
  type Options,
  type WriteOutcome,
  type Changes,
  type ConnectionEvent,
  type ConnectionState,
} from './app-connection-state.ts';
import { resolveAppIdentity } from './connection-identity.ts';
import {
  ensureEmailInlineImageSchema,
  readEmailInlineImage as readStoredEmailInlineImage,
} from './gmail-inline-images.ts';
import { ReconnectRequests, type Connection } from './reconnect-requests.ts';
export class ConnectionAccounts {
  protected readonly options: Options;
  protected readonly now: () => number;
  protected readonly usage: ConnectorUsage;
  readonly reconnects: ReconnectRequests;
  constructor(options: Options) {
    this.options = options;
    this.now = options.clock ?? Date.now;
    const { broker } = options;
    this.usage = new ConnectorUsage({
      db: options.db,
      clock: this.now,
      report: broker ? (from, to) => broker.usage(from, to) : null,
      ...(options.allowance ? { allowance: options.allowance } : {}),
    });
    this.reconnects = new ReconnectRequests({
      table: 'app_reconnect_requests',
      db: options.db,
      place: options.place,
      changed: options.changed,
      now: this.now,
    });
    options.db.exec(`
      DROP TABLE IF EXISTS managed_gmail_grants; DROP TABLE IF EXISTS managed_gmail_reads; DROP TABLE IF EXISTS managed_gmail_operations;
      DROP TABLE IF EXISTS managed_gmail_intents; DROP TABLE IF EXISTS managed_gmail_owners; DROP TABLE IF EXISTS managed_gmail_connections;
      CREATE TABLE IF NOT EXISTS app_connections (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, toolkit TEXT NOT NULL, remote TEXT NOT NULL UNIQUE, identity TEXT, label TEXT NOT NULL,
        state TEXT NOT NULL, pendingRemote TEXT, linkExpiresAt INTEGER, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, googleAccess TEXT, pendingGoogleServices TEXT);
      CREATE INDEX IF NOT EXISTS app_connections_owner ON app_connections(owner, toolkit);
      -- One row per approved write, claimed before it is sent, so an approval sends at most once (D-779).
      CREATE TABLE IF NOT EXISTS app_writes (cardId TEXT PRIMARY KEY, owner TEXT NOT NULL, connectionId TEXT NOT NULL, tool TEXT NOT NULL,
        status TEXT NOT NULL, result TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, chatId TEXT);
    `);
    ensureEmailInlineImageSchema(options.db);
    if (
      !options.db
        .prepare('PRAGMA table_info(app_writes)')
        .all()
        .some((column) => column.name === 'chatId')
    ) {
      options.db.exec('ALTER TABLE app_writes ADD COLUMN chatId TEXT');
      if (
        options.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='policy_cards'")
          .get()
      )
        options.db.exec(
          'UPDATE app_writes SET chatId=(SELECT chatId FROM policy_cards WHERE policy_cards.id=app_writes.cardId)',
        );
    }
    const columns = options.db.prepare('PRAGMA table_info(app_connections)').all();
    if (!columns.some((column) => column.name === 'googleAccess'))
      options.db.exec('ALTER TABLE app_connections ADD COLUMN googleAccess TEXT');
    if (!columns.some((column) => column.name === 'pendingGoogleServices'))
      options.db.exec('ALTER TABLE app_connections ADD COLUMN pendingGoogleServices TEXT');
    for (const { cardId } of options.db
      .prepare("SELECT cardId FROM app_writes WHERE status='sending'")
      .all() as { cardId: string }[])
      this.settle(cardId, 'needs_review', null);
  }
  get available() {
    return !!this.options.broker && !!this.options.key;
  }
  readEmailInlineImage(token: string): Buffer | null {
    return readStoredEmailInlineImage(this.options.db, token, this.now());
  }
  protected spend(owner: string) {
    if (!this.usage.reserve(owner)) throw failure('usage_cap', AT_CAP);
  }
  private notice() {
    if (!this.available)
      return 'App connections are not set up on this server yet. Tools on your computers still work.';
    this.usage.refresh();
    const base =
      'Bots can read from these accounts. Before they send, create or change anything, you see the exact change, and it runs once when you approve it. They cannot delete anything.';
    const level = this.usage.level,
      count = `${this.usage.used.toLocaleString()} of ${this.usage.cap.toLocaleString()} calls used this month.`;
    return level === 'capped'
      ? `${AT_CAP} ${count}`
      : level === 'warning'
        ? `${base} ${count} Bots stop using these accounts at the limit until next month.`
        : base;
  }
  protected broker(): AppBroker {
    if (!this.options.broker || !this.options.key)
      throw failure('not_configured', 'App connections are not set up on this server yet.');
    return this.options.broker;
  }
  protected userId(owner: string) {
    return `botroom_${createHmac('sha256', this.options.key).update(`botroom-composio-user-v1\0${owner}`).digest('base64url').slice(0, 32)}`;
  }
  protected rows(owner: string, toolkit?: AppId): Row[] {
    const sql = `SELECT * FROM app_connections WHERE owner=?${toolkit ? ' AND toolkit=?' : ''} ORDER BY createdAt, rowid`;
    return this.options.db
      .prepare(sql)
      .all(...(toolkit ? [owner, toolkit] : [owner]))
      .map((row) => Row.parse(row));
  }
  protected row(owner: string, id: string): Row {
    const row = this.options.db
      .prepare('SELECT * FROM app_connections WHERE owner=? AND id=?')
      .get(owner, id);
    if (!row) throw new ApplicationFailure('not_found', 'This connection was not found.');
    return Row.parse(row);
  }
  private update(id: string, fields: Changes) {
    const keys = Object.keys(fields);
    this.options.db
      .prepare(
        `UPDATE app_connections SET ${keys.map((k) => `${k}=?`).join(',')},updatedAt=? WHERE id=?`,
      )
      .run(
        ...keys.map((k) => (fields as Record<string, string | number | null>)[k] ?? null),
        this.now(),
        id,
      );
  }
  protected move(
    id: string,
    event: ConnectionEvent,
    fields: Omit<Changes, 'state'> = {},
    remote?: string,
    chatId: string | null = null,
  ): boolean {
    const current = this.options.db
      .prepare('SELECT state,owner,toolkit,label FROM app_connections WHERE id=?')
      .get(id) as (Omit<Connection, 'id'> & { state: ConnectionState }) | undefined;
    const next = current ? CONNECTION_EDGES[current.state]?.[event] : undefined;
    if (!current || !next) return false;
    const sameRemote = remote === undefined ? '' : ' AND remote=?',
      expected = remote === undefined ? [] : [remote];
    const keys = Object.keys(fields);
    const moved =
      next === 'gone'
        ? this.options.db
            .prepare(`DELETE FROM app_connections WHERE id=? AND state=?${sameRemote}`)
            .run(id, current.state, ...expected).changes === 1
        : this.options.db
            .prepare(
              `UPDATE app_connections SET state=?${keys.map((k) => `,${k}=?`).join('')},updatedAt=? WHERE id=? AND state=?${sameRemote}`,
            )
            .run(
              next,
              ...keys.map((k) => (fields as Record<string, string | number | null>)[k] ?? null),
              this.now(),
              id,
              current.state,
              ...expected,
            ).changes === 1;
    if (moved) {
      this.reconnects.follow({ id, ...current }, next, chatId);
      if (next === 'ready' && current.state === 'needs_reconnect')
        this.options.onReconnected?.({ id, ...current, state: next });
    }
    return moved;
  }
  reconcileReconnects() {
    this.reconnects.reconcile(
      this.options.db
        .prepare('SELECT id,owner,toolkit,label,state FROM app_connections')
        .all() as Connection[],
    );
  }
  private async discard(remote: string | null) {
    if (remote)
      try {
        await this.options.broker?.remove(remote);
      } catch {}
  }

  view(owner: string) {
    return ManagedConnections.parse({
      available: this.available,
      notice: this.notice(),
      apps: APPS.flatMap((app) => {
        const rows = this.rows(owner, app.id),
          canConnect = !(legacyGoogle as readonly string[]).includes(app.id);
        return canConnect || rows.length
          ? [
              {
                id: app.id,
                name: app.name,
                ...(app.id === 'github'
                  ? {
                      permissions: {
                        mode: 'provider_oauth' as const,
                        capabilities:
                          'Read repositories, issues, pull requests, code, Actions workflow runs, jobs and checks; open issues, comments and pull requests (writes require approval where needed).',
                        note: 'GitHub OAuth controls scopes and organization access. Private repos and Actions reads require repo scope, plus org approval where enabled.',
                        canReauthorize: true,
                        manageUrl: 'https://github.com/settings/applications',
                      },
                    }
                  : {}),
                connections: rows.map((row) => ({
                  id: row.id,
                  identity: row.identity,
                  label: row.label,
                  state: row.state,
                  reconnecting: row.state !== 'superseded' && row.pendingRemote !== null,
                  access: app.id === GOOGLE_ACCOUNT ? row.googleAccess : undefined,
                  pendingSignIn:
                    app.id === GOOGLE_ACCOUNT &&
                    (row.state === 'pending' || (row.state !== 'superseded' && row.pendingRemote))
                      ? {
                          startedAt: row.state === 'pending' ? row.createdAt : row.updatedAt,
                          services: row.pendingGoogleServices,
                        }
                      : undefined,
                })),
              },
            ]
          : [];
      }),
    });
  }
  async change(owner: string, input: unknown) {
    const change = ManagedConnectionChange.parse(input);
    return this.options.lock(`app-connections:${owner}`, async () => {
      if (change.action === 'connect') {
        const broker = this.broker(),
          app = findApp(change.app);
        if (!app) throw new ApplicationFailure('not_found', 'This app is not available.');
        if (
          this.rows(owner).filter(
            (row) => row.state === 'pending' || (row.state !== 'superseded' && row.pendingRemote),
          ).length >= 3
        )
          throw failure('connect_pending', 'Finish or cancel the sign-ins already open first.');
        const services = change.app === GOOGLE_ACCOUNT ? change.services : undefined;
        const link = await broker.link(app.id, this.userId(owner), services),
          id = randomUUID(),
          now = this.now();
        this.options.db
          .prepare(
            "INSERT INTO app_connections (id,owner,toolkit,remote,identity,label,state,pendingRemote,linkExpiresAt,createdAt,updatedAt,pendingGoogleServices) VALUES (?,?,?,?,NULL,'',?,NULL,?,?,?,?)",
          )
          .run(
            id,
            owner,
            app.id,
            link.remote,
            'pending',
            link.expiresAt,
            now,
            now,
            services?.join(',') ?? null,
          );
        return { view: this.view(owner), connect: { connectionId: id, url: link.url } };
      }
      if (change.action === 'check') {
        const notices = [];
        for (const { id } of this.rows(owner)) {
          const notice = await this.check(this.row(owner, id));
          if (notice) notices.push(notice);
        }
        return { view: this.view(owner), ...(notices.length ? { notice: notices.join(' ') } : {}) };
      }
      const row = this.row(owner, change.connectionId);
      if (change.action === 'reconnect') {
        if ((legacyGoogle as readonly string[]).includes(row.toolkit))
          throw failure('legacy_google_account', 'Choose Connect Google to sign in again.');
        if (row.state === 'pending' || row.state === 'removing')
          throw failure('not_ready', 'Finish adding this account first.');
        if (row.toolkit === GOOGLE_ACCOUNT && !change.services)
          throw failure(
            'google_services_required',
            'Choose the Google services you want to connect.',
          );
        if (row.toolkit !== GOOGLE_ACCOUNT && change.services)
          throw failure('wrong_app', 'Choose Google services on a Google account.');
        const link = await this.broker().link(row.toolkit, this.userId(owner), change.services);
        await this.discard(row.pendingRemote);
        this.update(row.id, {
          pendingRemote: link.remote,
          linkExpiresAt: link.expiresAt,
          pendingGoogleServices: change.services?.join(',') ?? null,
        });
        return { view: this.view(owner), connect: { connectionId: row.id, url: link.url } };
      }
      if (change.action === 'cancel' && row.state !== 'pending') {
        this.update(row.id, {
          pendingRemote: null,
          linkExpiresAt: null,
          pendingGoogleServices: null,
        });
        await this.discard(row.pendingRemote);
        return { view: this.view(owner) };
      }
      this.move(row.id, 'remove');
      try {
        await this.options.broker?.remove(row.remote);
        this.move(row.id, 'removed');
      } catch {
        return {
          view: this.view(owner),
          notice:
            'Bots can no longer use this account. Removing it from the connection service did not finish; try Remove again later.',
        };
      }
      await this.discard(row.pendingRemote);
      return { view: this.view(owner) };
    });
  }
  private identify(
    app: App,
    owner: string,
    remote: string,
    rows: Row[],
    services: readonly GoogleServiceName[],
  ) {
    return resolveAppIdentity({
      app,
      owner,
      userId: this.userId(owner),
      remote,
      rows,
      services,
      broker: this.broker(),
      spend: () => this.spend(owner),
    });
  }
  private async check(row: Row): Promise<string | null> {
    const broker = this.broker(),
      app = findApp(row.toolkit);
    if (!app || row.state === 'removing' || row.state === 'superseded') return null;
    const expired = row.linkExpiresAt !== null && row.linkExpiresAt <= this.now();
    try {
      const services = row.pendingGoogleServices ?? [];
      if (row.state === 'pending') {
        const state = await broker.status(row.remote, row.toolkit);
        if (state !== 'ready') {
          if (state === 'pending' && !expired) return null;
          this.move(row.id, 'abandon');
          await this.discard(row.remote);
          return `The ${app.name} sign-in did not finish. Start again with Connect.`;
        }
        const others = this.rows(row.owner, row.toolkit).filter(
          (other) => other.id !== row.id && other.state !== 'pending',
        );
        const { identity, label, googleAccess } = await this.identify(
          app,
          row.owner,
          row.remote,
          others,
          services,
        );
        if (identity && others.some((other) => other.identity === identity)) {
          this.move(row.id, 'abandon');
          await this.discard(row.remote);
          return `${identity} is already connected to ${app.name}. Nothing changed.`;
        }
        const signedIn = { identity, label, linkExpiresAt: null, pendingGoogleServices: null };
        if (row.toolkit === GOOGLE_ACCOUNT) this.activateGoogle(row, { ...signedIn, googleAccess });
        else this.move(row.id, 'ready', signedIn);
        return null;
      }
      if (row.pendingRemote) {
        const state = await broker.status(row.pendingRemote, row.toolkit);
        if (state === 'ready') {
          const { identity, googleAccess } = await this.identify(
            app,
            row.owner,
            row.pendingRemote,
            [],
            services,
          );
          if ((app.identity || row.toolkit === GOOGLE_ACCOUNT) && identity !== row.identity) {
            this.update(row.id, {
              pendingRemote: null,
              linkExpiresAt: null,
              pendingGoogleServices: null,
            });
            await this.discard(row.pendingRemote);
            return `That sign-in was a different account, so ${row.label} was not changed. Reconnect with ${row.label}, or connect the other account separately.`;
          }
          const signedIn = {
            remote: row.pendingRemote,
            pendingRemote: null,
            linkExpiresAt: null,
            pendingGoogleServices: null,
          };
          if (row.toolkit === GOOGLE_ACCOUNT)
            this.activateGoogle(row, { ...signedIn, googleAccess });
          else this.move(row.id, 'ready', signedIn);
          await this.discard(row.remote);
          return null;
        }
        if (state !== 'pending' || expired) {
          this.update(row.id, {
            pendingRemote: null,
            linkExpiresAt: null,
            pendingGoogleServices: null,
          });
          await this.discard(row.pendingRemote);
          return `The ${app.name} sign-in did not finish, so ${row.label} was not changed.`;
        }
        return null;
      }
      const state = await broker.status(row.remote, row.toolkit);
      if (state !== 'pending') this.move(row.id, state);
      return null;
    } catch (error) {
      return error instanceof ApplicationFailure && error.reason === 'identity_unavailable'
        ? error.message
        : `${app.name} could not be checked just now. Try again later.`;
    }
  }

  private activateGoogle(row: Row, changes: Omit<Changes, 'state'>) {
    const identity = changes.identity ?? row.identity;
    const previous = this.rows(row.owner).filter(
      (older) =>
        legacyGoogle.some((app) => app === older.toolkit) &&
        (older.identity === null || older.identity === identity),
    );
    const mailbox =
      row.state === 'pending'
        ? previous.find(
            (older) =>
              older.toolkit === 'gmail' &&
              older.identity === identity &&
              (older.state === 'ready' || older.state === 'needs_reconnect'),
          )
        : undefined;
    const db = this.options.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      this.move(row.id, 'ready', changes);
      for (const older of previous) this.move(older.id, 'supersede', { linkExpiresAt: null });
      if (mailbox) {
        const changeId = db.prepare('UPDATE app_connections SET id=? WHERE id=?');
        changeId.run(randomUUID(), mailbox.id);
        changeId.run(mailbox.id, row.id);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  protected settle(cardId: string, status: WriteOutcome, result: Record<string, unknown> | null) {
    const next = APP_WRITE_EDGES.sending[status];
    if (!next) return result;
    const changed = this.options.db
      .prepare(
        "UPDATE app_writes SET status=?,result=?,updatedAt=? WHERE cardId=? AND status='sending'",
      )
      .run(next, result ? JSON.stringify(result) : null, this.now(), cardId).changes;
    if (changed)
      try {
        this.options.onWriteOutcome?.(cardId, next);
      } catch {}
    return result;
  }
}
