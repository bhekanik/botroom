import type { DatabaseSync } from 'node:sqlite';

export type ViewSettingsValue = { nerdView: boolean };
export type ViewSettingsInput = { nerdView?: unknown };

const ACCOUNT = /^(?:owner|account:.{1,200})$/;
const fail: (message: string) => never = (message) => {
  throw new Error(message);
};

export class ViewSettings {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(store: { db: DatabaseSync }, { now = Date.now }: { now?: () => number } = {}) {
    this.db = store.db;
    this.now = now;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS view_settings (account TEXT PRIMARY KEY, nerdView INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0)',
    );
  }

  account(value: unknown): string {
    if (typeof value !== 'string' || !ACCOUNT.test(value)) fail('Signed-in account is missing.');
    return value;
  }

  view(account: unknown): ViewSettingsValue {
    if (typeof account !== 'string' || !ACCOUNT.test(account)) return { nerdView: false };
    return {
      nerdView:
        (
          this.db.prepare('SELECT nerdView FROM view_settings WHERE account=?').get(account) as
            | { nerdView: number }
            | undefined
        )?.nerdView === 1,
    };
  }

  set(account: unknown, input: ViewSettingsInput): ViewSettingsValue {
    const keys =
      input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input) : null;
    if (!keys || keys.some((key) => key !== 'nerdView')) fail('Unsupported view setting.');
    if (typeof input.nerdView !== 'boolean') fail('Choose on or off for Nerd view.');
    this.db
      .prepare(
        'INSERT INTO view_settings(account,nerdView,updated) VALUES(?,?,?) ON CONFLICT(account) DO UPDATE SET nerdView=excluded.nerdView, updated=excluded.updated',
      )
      .run(this.account(account), input.nerdView ? 1 : 0, this.now());
    return this.view(account);
  }
}
