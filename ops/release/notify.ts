import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const RELEASE_STATES = ['held', 'failed', 'rolled-back', 'low-disk'];

export interface ReleasePayload {
  v: 1;
  kind: 'release';
  state: string;
  commit: string;
  url: string;
  tag: string;
}

interface ReleasePush {
  available: boolean;
  deliver(row: unknown, payload: ReleasePayload): Promise<unknown>;
}
type PushConstructor = new (options: {
  db: DatabaseSync;
  secret: string;
  store: null;
  attention: null;
  bus: null;
}) => ReleasePush;

export interface NotifyOwnerOptions {
  appDir: string;
  dataDir: string;
  secret: string;
  state: string;
  sha: string;
  owner?: string;
}

export function releasePayload(state: string, sha: string): ReleasePayload {
  if (!RELEASE_STATES.includes(state)) throw new Error(`unknown release state ${state}`);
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
  owner = 'owner',
}: NotifyOwnerOptions): Promise<number> {
  const { Push } = (await import(
    pathToFileURL(join(appDir, 'server/notifications/push.ts')).href
  )) as { Push: PushConstructor };
  const db = new DatabaseSync(join(dataDir, 'app.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const push = new Push({ db, secret, store: null, attention: null, bus: null });
    if (!push.available) return 0;
    const payload = releasePayload(state, sha);
    const rows = db.prepare('SELECT * FROM push_subscriptions WHERE account=?').all(owner);
    const results = await Promise.all(rows.map((row) => push.deliver(row, payload)));
    return results.filter(Boolean).length;
  } finally {
    db.close();
  }
}
