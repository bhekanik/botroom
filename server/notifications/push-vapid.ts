import type { DatabaseSync } from 'node:sqlite';
import { generateVAPIDKeys } from 'web-push';
import type { VapidKeys } from 'web-push';
import { decryptKey, deriveDataKey, encryptKey } from '../vault/index.ts';
import type { Sealed } from '../vault/index.ts';
import { PushError } from './push-subscriptions.ts';

const CONTEXT = Buffer.from('botroom/push-vapid/v1 aes-256-gcm', 'utf8');
const VERSION = 1;
const SEALED_AS = ['push', 'vapid-private-key'] as const;

type VapidRow = Sealed & { id: number; version: number; publicKey: string; created: number };

export function deriveVapidDataKey(secret: unknown): Buffer | null {
  return secret ? deriveDataKey(secret, { context: CONTEXT }) : null;
}

export function initVapidTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS push_vapid (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, publicKey TEXT NOT NULL,
      iv BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS push_sent (key TEXT PRIMARY KEY, created INTEGER NOT NULL);`);
}

export function loadOrCreateVapid(
  db: DatabaseSync,
  dataKey: Buffer | null,
  now: () => number,
): VapidKeys {
  if (!dataKey)
    throw new PushError('Notifications need the server secret (BETTER_AUTH_SECRET).', 503);
  const row = db.prepare('SELECT * FROM push_vapid WHERE id=1').get() as VapidRow | undefined;
  if (row) {
    try {
      return {
        publicKey: row.publicKey,
        privateKey: decryptKey(dataKey, ...SEALED_AS, row),
      };
    } catch {
      throw new PushError(
        'The notification key can’t be read. The server secret has changed.',
        503,
      );
    }
  }
  const keys = generateVAPIDKeys();
  const sealed = encryptKey(dataKey, ...SEALED_AS, keys.privateKey);
  db.prepare('INSERT OR IGNORE INTO push_vapid VALUES (1,?,?,?,?,?,?)').run(
    VERSION,
    keys.publicKey,
    sealed.iv,
    sealed.ciphertext,
    sealed.tag,
    now(),
  );
  return loadOrCreateVapid(db, dataKey, now);
}
