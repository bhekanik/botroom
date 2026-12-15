import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type DevicePlatform = 'ios' | 'macos';
export type ApnsEnvironment = 'sandbox' | 'production';
export type DeviceRow = {
  id: string;
  token: string;
  account: string;
  sessionContext: string;
  bundleId: string;
  platform: DevicePlatform;
  environment: ApnsEnvironment;
  appBuild: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  lastSuccessAt: number | null;
  voipToken: string | null;
};
export type DeviceRegistration = Pick<
  DeviceRow,
  'token' | 'bundleId' | 'platform' | 'environment' | 'appBuild'
> & {
  voipToken?: string | null;
};
export type DeviceView = Omit<
  DeviceRow,
  'token' | 'account' | 'sessionContext' | 'bundleId' | 'voipToken'
> & {
  hasVoipToken: boolean;
};
export type DeviceIdentity = Pick<DeviceRow, 'id' | 'account' | 'sessionContext' | 'token'>;

export function migrateDevices(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS push_devices (
    id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, account TEXT NOT NULL, sessionContext TEXT NOT NULL,
    bundleId TEXT NOT NULL, platform TEXT NOT NULL CHECK(platform IN ('ios','macos')),
    environment TEXT NOT NULL CHECK(environment IN ('sandbox','production')),
    appBuild TEXT NOT NULL, label TEXT NOT NULL, createdAt INTEGER NOT NULL,
    lastSeenAt INTEGER NOT NULL, lastSuccessAt INTEGER, voipToken TEXT);
    CREATE INDEX IF NOT EXISTS push_devices_account ON push_devices(account);
    CREATE INDEX IF NOT EXISTS push_devices_session ON push_devices(sessionContext);`);
  const cols = db.prepare('PRAGMA table_info(push_devices)').all() as { name: string }[];
  if (!cols.some((col) => col.name === 'voipToken')) {
    db.exec('ALTER TABLE push_devices ADD COLUMN voipToken TEXT');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS push_devices_voip_token ON push_devices(voipToken) WHERE voipToken IS NOT NULL',
  );
}

export class Devices {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor({ db, now = Date.now }: { db: DatabaseSync; now?: () => number }) {
    this.db = db;
    this.now = now;
    migrateDevices(db);
  }
  register(account: string, sessionContext: string, input: DeviceRegistration) {
    const now = this.now();
    const existing = this.db
      .prepare('SELECT id, voipToken FROM push_devices WHERE token=?')
      .get(input.token) as { id: string; voipToken: string | null } | undefined;
    const nextVoipToken =
      input.platform !== 'ios'
        ? null
        : input.voipToken === undefined
          ? (existing?.voipToken ?? null)
          : input.voipToken;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (nextVoipToken) {
        this.db
          .prepare('UPDATE push_devices SET voipToken=NULL WHERE voipToken=? AND token<>?')
          .run(nextVoipToken, input.token);
      }
      const row = this.db
        .prepare(`INSERT INTO push_devices
        (id,token,account,sessionContext,bundleId,platform,environment,appBuild,label,createdAt,lastSeenAt,lastSuccessAt,voipToken)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL,?) ON CONFLICT(token) DO UPDATE SET
        account=excluded.account, sessionContext=excluded.sessionContext, bundleId=excluded.bundleId, platform=excluded.platform,
        environment=excluded.environment, appBuild=excluded.appBuild, label=excluded.label, lastSeenAt=excluded.lastSeenAt,
        voipToken=excluded.voipToken
        RETURNING id,createdAt`)
        .get(
          randomUUID(),
          input.token,
          account,
          sessionContext,
          input.bundleId,
          input.platform,
          input.environment,
          input.appBuild,
          input.platform === 'ios' ? 'iPhone · Botroom app' : 'Mac · Botroom app',
          now,
          now,
          nextVoipToken,
        ) as Pick<DeviceRow, 'id' | 'createdAt'>;
      this.db
        .prepare(`DELETE FROM push_devices WHERE account=? AND id NOT IN
        (SELECT id FROM push_devices WHERE account=? ORDER BY lastSeenAt DESC,rowid DESC LIMIT 10)`)
        .run(account, account);
      this.db.exec('COMMIT');
      return { data: { id: row.id, registeredAt: row.createdAt }, created: !existing };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  list(account: string) {
    const rows = this.db
      .prepare(
        'SELECT id,platform,environment,appBuild,label,createdAt,lastSeenAt,lastSuccessAt,voipToken FROM push_devices WHERE account=? ORDER BY lastSeenAt DESC',
      )
      .all(account) as (Omit<DeviceView, 'hasVoipToken'> & { voipToken: string | null })[];
    return {
      devices: rows.map(({ voipToken, ...rest }) => ({
        ...rest,
        hasVoipToken: Boolean(voipToken),
      })),
    };
  }
  clearVoipToken(row: Pick<DeviceRow, 'id' | 'account' | 'sessionContext' | 'voipToken'>) {
    if (!row.voipToken) return;
    this.db
      .prepare(
        'UPDATE push_devices SET voipToken=NULL WHERE id=? AND account=? AND sessionContext=? AND voipToken=?',
      )
      .run(row.id, row.account, row.sessionContext, row.voipToken);
  }
  voipRows(account: string) {
    return this.db
      .prepare(
        "SELECT * FROM push_devices WHERE account=? AND platform='ios' AND voipToken IS NOT NULL ORDER BY lastSeenAt DESC LIMIT 3",
      )
      .all(account) as (DeviceRow & { voipToken: string })[];
  }
  remove(account: string, id: string) {
    return {
      removed:
        this.db.prepare('DELETE FROM push_devices WHERE id=? AND account=?').run(id, account)
          .changes === 1,
    };
  }
  current(row: DeviceIdentity) {
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 FROM push_devices WHERE id=? AND account=? AND sessionContext=? AND token=?',
        )
        .get(row.id, row.account, row.sessionContext, row.token),
    );
  }
  prune(row: DeviceIdentity) {
    this.db
      .prepare('DELETE FROM push_devices WHERE id=? AND account=? AND sessionContext=? AND token=?')
      .run(row.id, row.account, row.sessionContext, row.token);
  }
  endSession(context: string) {
    this.db.prepare('DELETE FROM push_devices WHERE sessionContext=?').run(context);
  }
  rows(account: string) {
    return this.db
      .prepare('SELECT * FROM push_devices WHERE account=?')
      .all(account) as DeviceRow[];
  }
}
