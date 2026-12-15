import type { DatabaseSync } from 'node:sqlite';
import { deviceLabel } from './push-payloads.ts';

export const PUSH_HOSTS = [
  'fcm.googleapis.com',
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
];
const MAX_SUBSCRIPTIONS_PER_ACCOUNT = 10;
export const LEGACY_KEEP_MS = 30 * 24 * 3600_000;

export type PushSubscriptionRow = {
  endpoint: string;
  account: string;
  sessionContext: string | null;
  p256dh: string;
  auth: string;
  label: string;
  created: number;
  lastSuccess: number | null;
  legacyUntil: number | null;
};
export type PushDeviceView = Pick<
  PushSubscriptionRow,
  'endpoint' | 'label' | 'created' | 'lastSuccess'
>;
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  renew?: boolean;
  previousEndpoint?: string;
};

export class PushError extends Error {
  declare status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const b64url = /^[A-Za-z0-9_-]+$/;
const decodedLength = (value: unknown) =>
  typeof value === 'string' && b64url.test(value) ? Buffer.from(value, 'base64url').length : -1;
const hostAllowed = (host: string, hosts: string[]) =>
  hosts.some((allowed) => (allowed.startsWith('.') ? host.endsWith(allowed) : host === allowed));

export function migratePushSubscriptions(db: DatabaseSync, now: number) {
  db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, account TEXT NOT NULL, sessionContext TEXT,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL, created INTEGER NOT NULL, lastSuccess INTEGER, legacyUntil INTEGER);
    CREATE INDEX IF NOT EXISTS push_subscriptions_account ON push_subscriptions(account);`);
  const columns = new Set(
    (
      db.prepare("SELECT name FROM pragma_table_info('push_subscriptions')").all() as {
        name: string;
      }[]
    ).map((column) => column.name),
  );
  if (!columns.has('legacyUntil') || !columns.has('sessionContext')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!columns.has('legacyUntil'))
        db.exec('ALTER TABLE push_subscriptions ADD COLUMN legacyUntil INTEGER');
      if (!columns.has('sessionContext')) {
        db.exec('ALTER TABLE push_subscriptions ADD COLUMN sessionContext TEXT');
        db.prepare('UPDATE push_subscriptions SET legacyUntil=?').run(now + LEGACY_KEEP_MS);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions(sessionContext)',
  );
}

export function removeExpiredLegacy(db: DatabaseSync, now: number) {
  db.prepare('DELETE FROM push_subscriptions WHERE sessionContext IS NULL AND legacyUntil<=?').run(
    now,
  );
}

type SaveInput = {
  account: string;
  sessionContext: string;
  input: PushSubscriptionInput;
  userAgent: string;
};

function validInput(hosts: string[], sessionContext: string, input: PushSubscriptionInput) {
  if (!sessionContext) throw new PushError('Sign in to turn on notifications.', 403);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new PushError('Send the subscription.');
  const { endpoint, keys } = input;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new PushError('That subscription endpoint isn’t a URL.');
  }
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > 2048 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password
  )
    throw new PushError('That subscription endpoint isn’t valid.');
  if (!hostAllowed(url.hostname, hosts)) throw new PushError('That push service isn’t supported.');
  if (
    !keys ||
    typeof keys !== 'object' ||
    decodedLength(keys.p256dh) !== 65 ||
    decodedLength(keys.auth) !== 16
  )
    throw new PushError('The subscription keys aren’t valid.');
  if (input.previousEndpoint !== undefined && !input.renew)
    throw new PushError('Send the old endpoint only when renewing.');
  return { endpoint, keys };
}

export function saveSubscription(
  db: DatabaseSync,
  hosts: string[],
  now: number,
  { account, sessionContext, input, userAgent }: SaveInput,
) {
  const { endpoint, keys } = validInput(hosts, sessionContext, input);
  if (input.renew)
    return renewSubscription(db, now, {
      account,
      sessionContext,
      endpoint,
      keys,
      input,
      userAgent,
    });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO push_subscriptions(endpoint,account,sessionContext,p256dh,auth,label,created,lastSuccess) VALUES (?,?,?,?,?,?,?,NULL)
      ON CONFLICT(endpoint) DO UPDATE SET account=excluded.account, sessionContext=excluded.sessionContext, p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, legacyUntil=NULL`).run(
      endpoint,
      account,
      sessionContext,
      keys.p256dh,
      keys.auth,
      deviceLabel(userAgent),
      now,
    );
    db.prepare(`DELETE FROM push_subscriptions WHERE account=? AND endpoint NOT IN
      (SELECT endpoint FROM push_subscriptions WHERE account=? ORDER BY created DESC, rowid DESC LIMIT ?)`).run(
      account,
      account,
      MAX_SUBSCRIPTIONS_PER_ACCOUNT,
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { subscribed: true };
}

function renewSubscription(
  db: DatabaseSync,
  now: number,
  {
    account,
    sessionContext,
    endpoint,
    keys,
    input,
    userAgent,
  }: SaveInput & { endpoint: string; keys: PushSubscriptionInput['keys'] },
) {
  removeExpiredLegacy(db, now);
  const label = deviceLabel(userAgent);
  const refreshed = db
    .prepare(
      'UPDATE push_subscriptions SET sessionContext=?, p256dh=?, auth=?, label=?, legacyUntil=NULL WHERE endpoint=? AND account=?',
    )
    .run(sessionContext, keys.p256dh, keys.auth, label, endpoint, account);
  if (refreshed.changes) return { subscribed: true };
  const previous = input.previousEndpoint;
  if (typeof previous !== 'string' || previous === endpoint) return { subscribed: false };
  const replaced = db
    .prepare(
      `UPDATE push_subscriptions SET endpoint=?, sessionContext=?, p256dh=?, auth=?, label=?, legacyUntil=NULL
        WHERE endpoint=? AND account=? AND NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint=?)`,
    )
    .run(endpoint, sessionContext, keys.p256dh, keys.auth, label, previous, account, endpoint);
  return { subscribed: replaced.changes > 0 };
}
