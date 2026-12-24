import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash, createECDH, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Notification } from '@parse/node-apn';
import { RELEASE_TEXT, notifyOwner } from '../../ops/release/notify.ts';
import { createOwnerStore } from '../../server/access/owner.ts';
import { Devices } from '../../server/identity/devices.ts';
import { Push } from '../../server/notifications/push.ts';

const SECRET = 's'.repeat(40);
const SHA = 'c'.repeat(40);
const OWNER = 'owner@example.com';
const contextOf = (id: string) => createHash('sha256').update(id).digest('hex');

function workspace(t: TestContext) {
  const dataDir = mkdtempSync(join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'release-notify-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const access = new DatabaseSync(join(dataDir, 'access.sqlite'));
  access.exec(
    'CREATE TABLE user(id TEXT, email TEXT, createdAt INTEGER); CREATE TABLE session(id TEXT, userId TEXT, expiresAt INTEGER)',
  );
  access.prepare('INSERT INTO user VALUES (?,?,1)').run('u1', OWNER);
  access.prepare('INSERT INTO session VALUES (?,?,?)').run('live', 'u1', Date.now() + 3600_000);
  access.prepare('INSERT INTO session VALUES (?,?,?)').run('ended', 'u1', Date.now() - 1000);
  createOwnerStore(access, '');
  access.close();
  const app = new DatabaseSync(join(dataDir, 'app.sqlite'));
  const push = new Push({
    db: app,
    secret: SECRET,
    store: { chat: () => assert.fail(), bots: () => [] } as never,
    attention: { pending: () => [] },
    bus: null as never,
  });
  const devices = new Devices({ db: app });
  const browser = (session: string) => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    push.subscribe('owner', contextOf(session), {
      endpoint: `https://fcm.googleapis.com/fcm/send/${session}`,
      keys: {
        p256dh: ecdh.getPublicKey('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    });
  };
  const phone = (session: string, token: string) =>
    devices.register('owner', contextOf(session), {
      token,
      bundleId: 'com.example.Botroom',
      platform: 'ios',
      environment: 'production',
      appBuild: '1',
    });
  browser('live');
  browser('ended');
  phone('live', 'a'.repeat(64));
  phone('ended', 'b'.repeat(64));
  app.close();
  return dataDir;
}

test('a release notice reaches the browser and the phone of a live sign-in, and no device of an ended one', async (t) => {
  const dataDir = workspace(t);
  const web: { endpoint: string; payload: unknown }[] = [];
  const apple: { token: string; notification: Notification }[] = [];
  let closed = 0;
  const delivered = await notifyOwner({
    appDir: resolve('.'),
    dataDir,
    secret: SECRET,
    state: 'fetch-failed',
    sha: SHA,
    send: async (subscription, payload) => {
      web.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
    },
    apns: {
      config: { keyId: 'k', teamId: 't', keyFile: resolve('package.json'), topic: 'com.example' },
      provider: () => ({
        send: async (notification, token) => {
          apple.push({ token, notification });
          return { sent: [{}] };
        },
        shutdown: () => closed++,
      }),
    },
  });
  assert.equal(delivered, 2);
  assert.deepEqual(web, [
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/live',
      payload: {
        v: 1,
        kind: 'release',
        state: 'fetch-failed',
        commit: 'ccccccc',
        url: '/',
        tag: 'release-ccccccc',
      },
    },
  ]);
  assert.deepEqual(
    apple.map(({ token }) => token),
    ['a'.repeat(64)],
  );
  const aps = JSON.parse(JSON.stringify(apple[0]!.notification));
  assert.deepEqual(aps.aps.alert, {
    title: 'Botroom release',
    body: `Release ccccccc ${RELEASE_TEXT['fetch-failed']}`,
  });
  assert.equal('badge' in aps.aps, false);
  assert.equal(aps.kind, 'release');
  assert.equal(closed, 1);
});

test('a notifier that cannot read the sign-ins fails, and removes no device', async (t) => {
  const dataDir = workspace(t);
  rmSync(join(dataDir, 'access.sqlite'));
  await assert.rejects(
    notifyOwner({ appDir: resolve('.'), dataDir, secret: SECRET, state: 'held', sha: SHA }),
  );
  const db = new DatabaseSync(join(dataDir, 'app.sqlite'));
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions').get()!.n, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM push_devices').get()!.n, 2);
  db.close();
});

test('the service worker and the Apple notice use the same words for every release state', () => {
  const worker = readFileSync('web/pwa/sw.js', 'utf8');
  const block = /const RELEASE = \{([\s\S]*?)\n  \};/.exec(worker)![1]!;
  const words = Object.fromEntries(
    [...block.matchAll(/^\s*'?([a-z-]+)'?:\s*'([^']+)',$/gm)].map((match) => [match[1], match[2]]),
  );
  assert.deepEqual(words, RELEASE_TEXT);
});
