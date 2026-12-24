import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { ApnsOptions } from '../../server/notifications/apns.ts';
import type { PushOptions } from '../../server/notifications/push.ts';

export const RELEASE_TEXT = {
  held: 'held for your approval',
  failed: 'failed; the live release is unchanged',
  'rolled-back': 'rolled back to the previous release',
  'low-disk': 'is live, but the server disk is low; free space before the next release',
  'fetch-failed':
    'is live, but the server cannot get new code from GitHub; new releases cannot start',
};
type ReleaseState = keyof typeof RELEASE_TEXT;

export interface ReleasePayload {
  v: 1;
  kind: 'release';
  state: ReleaseState;
  commit: string;
  url: string;
  tag: string;
}

type SessionActive = (context: string, account: string) => boolean;
type PushRow = Record<string, unknown>;
interface ReleasePush {
  available: boolean;
  deliver(row: PushRow, payload: ReleasePayload): Promise<boolean>;
}
type PushModule = {
  Push: new (options: {
    db: DatabaseSync;
    secret: string;
    store: null;
    attention: null;
    bus: null;
    sessionActive: SessionActive;
    send?: PushOptions['send'];
  }) => ReleasePush;
};
type ApnsModule = typeof import('../../server/notifications/apns.ts');
type DevicesModule = typeof import('../../server/identity/devices.ts');
type OwnerModule = typeof import('../../server/access/owner.ts');
type SessionsModule = typeof import('../../server/access/sessions.ts');

export interface NotifyOwnerOptions {
  appDir: string;
  dataDir: string;
  secret: string;
  state: string;
  sha: string;
  ownerLogin?: string;
  send?: PushOptions['send'];
  apns?: Pick<ApnsOptions, 'config' | 'provider'>;
}

const isReleaseState = (state: string): state is ReleaseState => Object.hasOwn(RELEASE_TEXT, state);

export function releasePayload(state: string, sha: string): ReleasePayload {
  if (!isReleaseState(state)) throw new Error(`unknown release state ${state}`);
  if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new Error('commit must be a hex sha');
  return {
    v: 1,
    kind: 'release',
    state,
    commit: sha.slice(0, 7),
    url: '/',
    tag: `release-${sha.slice(0, 7)}`,
  };
}

export async function notifyOwner({
  appDir,
  dataDir,
  secret,
  state,
  sha,
  ownerLogin = '',
  send,
  apns: apnsOptions = {},
}: NotifyOwnerOptions): Promise<number> {
  const payload = releasePayload(state, sha);
  const load = async <Module>(path: string) =>
    (await import(pathToFileURL(join(appDir, path)).href)) as Module;
  const { Push } = await load<PushModule>('server/notifications/push.ts');
  const { Apns } = await load<ApnsModule>('server/notifications/apns.ts');
  const { Devices } = await load<DevicesModule>('server/identity/devices.ts');
  const { createOwnerStore } = await load<OwnerModule>('server/access/owner.ts');
  const { sessionActive } = await load<SessionsModule>('server/access/sessions.ts');
  const access = new DatabaseSync(join(dataDir, 'access.sqlite'), { readOnly: true });
  try {
    const owner = createOwnerStore(access, ownerLogin);
    const active: SessionActive = (context, account) =>
      sessionActive(access, owner, context, account);
    const db = new DatabaseSync(join(dataDir, 'app.sqlite'));
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      const push = new Push({
        db,
        secret,
        store: null,
        attention: null,
        bus: null,
        sessionActive: active,
        ...(send ? { send } : {}),
      });
      const apns = new Apns({
        devices: new Devices({ db }),
        sessionActive: active,
        ...apnsOptions,
      });
      try {
        const browsers = push.available
          ? (db
              .prepare('SELECT * FROM push_subscriptions WHERE account=?')
              .all('owner') as PushRow[])
          : [];
        const apps = apns.available ? await apns.targets('owner') : [];
        const notice = {
          kind: payload.kind,
          body: `Release ${payload.commit} ${RELEASE_TEXT[payload.state]}`,
          tag: payload.tag,
          url: payload.url,
        };
        const results = await Promise.all([
          ...browsers.map((row) => push.deliver(row, payload)),
          ...apps.map((row) => apns.deliver(row, notice, 0)),
        ]);
        return results.filter(Boolean).length;
      } finally {
        apns.close();
      }
    } finally {
      db.close();
    }
  } finally {
    access.close();
  }
}
