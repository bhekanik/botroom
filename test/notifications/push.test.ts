import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as webpush from 'web-push';
import ece from 'http_ece';
import { Store } from '../../server/store/store.ts';
import { Privacy } from '../../server/access/index.ts';
import { EventBus } from '../../server/notifications/events.ts';
import { Push } from '../../server/notifications/push.ts';
import { Execution } from '../../server/execution/execution.ts';
import { filterAttention } from '../../server/application/privacy-routes.ts';
import type { PushSubscription, RequestOptions } from 'web-push';
import type {
  AttentionItem,
  PushOptions,
  PushSubscriptionInput,
} from '../../server/notifications/index.ts';

type RequestDetails = {
  method: string;
  endpoint: string;
  body: Buffer;
  headers: {
    Authorization?: string;
    authorization?: string;
    'Content-Encoding'?: string;
    TTL?: number;
    ttl?: number;
    Topic?: string;
    topic?: string;
  };
};
type WorldOptions = {
  send?: PushOptions['send'];
  secret?: string;
  db?: DatabaseSync;
  now?: () => number;
  sessionActive?: PushOptions['sessionActive'];
  visibleItems?: (parts: {
    store: Store;
    privacy: Privacy;
  }) => NonNullable<PushOptions['visibleItems']>;
};

const SECRET = 'a-test-secret-that-is-long-enough';
const A = 'account:alice',
  B = 'account:bob';

function device(host = 'fcm.googleapis.com', id = randomBytes(6).toString('hex')) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    endpoint: `https://${host}/send/${id}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
  };
}

function fakeService(
  respond: (
    request: RequestDetails,
    subscription: PushSubscription,
  ) => { status: number } = () => ({ status: 201 }),
) {
  const sent: { endpoint: string; request: RequestDetails; plain: null; status: number }[] = [];
  const send = (async (
    subscription: PushSubscription,
    payload: string,
    options: RequestOptions,
  ) => {
    const request = (
      webpush as typeof webpush & {
        generateRequestDetails(
          subscription: PushSubscription,
          payload: string,
          options: RequestOptions,
        ): RequestDetails;
      }
    ).generateRequestDetails(subscription, payload, options);
    const result = respond(request, subscription);
    sent.push({ endpoint: subscription.endpoint, request, plain: null, status: result.status });
    if (result.status >= 400)
      throw Object.assign(new Error('push service refused'), { statusCode: result.status });
    return result;
  }) as unknown as NonNullable<PushOptions['send']>;
  return { sent, send };
}
const decrypt = (request: RequestDetails, d: ReturnType<typeof device>) =>
  JSON.parse(
    ece
      .decrypt(request.body, { version: 'aes128gcm', privateKey: d.ecdh, authSecret: d.auth })
      .toString('utf8'),
  );

function world({
  send,
  secret = SECRET,
  db = new DatabaseSync(':memory:'),
  now = Date.now,
  sessionActive = () => true,
  visibleItems,
}: WorldOptions = {}) {
  const store = new Store(':memory:');
  const privacy = new Privacy(store);
  privacy.migrate();
  const bot = store.createBot({
    name: 'Researcher',
    instructions: 'Help',
    provider: 'openai',
    model: 'gpt',
  });
  privacy.recordBot(bot.id, A);
  const items: AttentionItem[] = [];
  const attention = { pending: () => items };
  const bus = new EventBus();
  const push = new Push({
    db,
    secret,
    store,
    privacy,
    attention,
    bus,
    send,
    now,
    sessionActive,
    ...(visibleItems ? { visibleItems: visibleItems({ store, privacy }) } : {}),
  });
  const chat = (id: string, owner: string, title = 'Plan') => {
    store.addChat(id, bot.id, title);
    privacy.recordChat(id, owner);
    return id;
  };
  const need = (chatId: string, target: string) =>
    items.push({ id: target, chatId, kind: 'input', target });
  return { store, privacy, bot, items, attention, bus, push, chat, need, db };
}

test('the signing key is made once, kept encrypted, and reads back the same after a restart', () => {
  const db = new DatabaseSync(':memory:');
  const first = world({ db }).push.vapid();
  assert.match(first.publicKey, /^[A-Za-z0-9_-]{87}$/);
  const row = db.prepare('SELECT * FROM push_vapid').get() as { ciphertext: Uint8Array };
  assert.equal(
    Buffer.from(row.ciphertext).includes(Buffer.from(first.privateKey)),
    false,
    'private key is not stored in the clear',
  );
  assert.equal(
    JSON.stringify(
      Object.values(row).map((v) =>
        Buffer.isBuffer(v) || v instanceof Uint8Array
          ? Buffer.from(v).toString('latin1')
          : String(v),
      ),
    ).includes(first.privateKey),
    false,
  );
  assert.deepEqual(world({ db }).push.vapid(), first, 'a restarted server reads the same pair');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM push_vapid').get() as { n: number }).n, 1);
  assert.throws(() => world({ db, secret: 'another-secret-that-is-long-enough' }).push.vapid(), {
    status: 503,
  });
  assert.throws(() => world({ secret: '' }).push.vapid(), { status: 503 });
});

const DAY = 24 * 3600_000;
function legacyTable(...devices: ReturnType<typeof device>[]) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE push_subscriptions (endpoint TEXT PRIMARY KEY, account TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    label TEXT NOT NULL, created INTEGER NOT NULL, lastSuccess INTEGER)`);
  for (const d of devices)
    db.prepare('INSERT INTO push_subscriptions VALUES (?,?,?,?,?,?,NULL)').run(
      d.endpoint,
      A,
      d.keys.p256dh,
      d.keys.auth,
      'Mac · Safari',
      1,
    );
  return db;
}
const owners = (db: DatabaseSync) =>
  db
    .prepare('SELECT endpoint, sessionContext FROM push_subscriptions ORDER BY endpoint')
    .all()
    .map((row) => ({ ...row }));

test('a subscription from before sign-ins owned them survives the start, moves to the sign-in that registers it again, and goes when that sign-in ends', async () => {
  const d = device();
  const db = legacyTable(d);
  const service = fakeService();
  const w = world({ db, send: service.send });
  assert.deepEqual(owners(db), [{ endpoint: d.endpoint, sessionContext: null }]);
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((entry) => entry.endpoint),
    [d.endpoint],
  );
  assert.deepEqual(w.push.sessionContexts(A), []);

  w.push.subscribe(A, 'session-a', { endpoint: d.endpoint, keys: d.keys });
  assert.deepEqual(owners(db), [{ endpoint: d.endpoint, sessionContext: 'session-a' }]);
  assert.deepEqual(w.push.sessionContexts(A), ['session-a']);
  w.push.endSession('session-a');
  assert.deepEqual(owners(db), []);
});

test('a subscription from before sign-ins owned them is removed 30 days after the first start that kept it, if no sign-in registered it again', async () => {
  const kept = device(),
    renewed = device();
  const db = legacyTable(kept, renewed);
  const released = 1_000 * DAY;
  let now = released;
  const service = fakeService();
  const first = world({ db, now: () => now, send: service.send });
  first.push.subscribe(A, 'session-a', { endpoint: renewed.endpoint, keys: renewed.keys });
  first.push.close();

  now = released + 29 * DAY;
  const restarted = world({ db, now: () => now, send: service.send });
  restarted.push.start();
  assert.equal(owners(db).length, 2, 'a later start does not move the deadline');
  restarted.push.close();

  now = released + 30 * DAY - 1;
  const w = world({ db, now: () => now, send: service.send });
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((entry) => entry.endpoint).sort(),
    [kept.endpoint, renewed.endpoint].sort(),
  );

  now = released + 30 * DAY;
  service.sent.length = 0;
  w.need(w.chat('c2', A), 'approval-2');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((entry) => entry.endpoint),
    [renewed.endpoint],
  );
  assert.deepEqual(owners(db), [{ endpoint: renewed.endpoint, sessionContext: 'session-a' }]);
  w.push.close();

  const late = legacyTable(kept);
  now = released + 40 * DAY;
  const fresh = world({ db: late, now: () => now });
  fresh.push.start();
  assert.equal(
    owners(late).length,
    1,
    'a server that first starts later counts from its own start',
  );
  fresh.push.close();
});

test('subscribing: only real push services over https with real keys, and each account sees only its own devices', () => {
  const { push } = world();
  const d = device();
  assert.deepEqual(
    push.subscribe(
      A,
      'session',
      { endpoint: d.endpoint, keys: d.keys },
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
    ),
    { subscribed: true },
  );
  assert.equal(push.devices(A)[0]!.label, 'iPhone or iPad · Safari');
  const bad: unknown[] = [
    { endpoint: 'http://fcm.googleapis.com/send/x', keys: d.keys },
    { endpoint: 'https://127.0.0.1/send/x', keys: d.keys },
    { endpoint: 'https://internal.example.test/send/x', keys: d.keys },
    { endpoint: 'https://fcm.googleapis.com.evil.test/send/x', keys: d.keys },
    { endpoint: 'https://user:pw@fcm.googleapis.com/send/x', keys: d.keys },
    { endpoint: d.endpoint, keys: { p256dh: 'AAAA', auth: d.keys.auth } },
    { endpoint: d.endpoint, keys: { p256dh: d.keys.p256dh, auth: 'AAAA' } },
    { endpoint: d.endpoint },
    { keys: d.keys },
    null,
    [],
    'x',
  ];
  for (const input of bad)
    assert.throws(
      () => push.subscribe(B, 'session', input as PushSubscriptionInput),
      { status: 400 },
      JSON.stringify(input)?.slice(0, 60),
    );
  assert.deepEqual(push.devices(B), []);
  assert.deepEqual(push.unsubscribe(B, d.endpoint), { subscribed: false });
  assert.equal(push.devices(A).length, 1);
  push.unsubscribe(A, d.endpoint);
  assert.equal(push.devices(A).length, 0);
  push.subscribe(A, 'session', { endpoint: d.endpoint, keys: d.keys });
  push.subscribe(B, 'session', { endpoint: d.endpoint, keys: d.keys });
  assert.deepEqual([push.devices(A).length, push.devices(B).length], [0, 1]);
});

test('the count is per account: an ask only its owner can see is not counted for anyone else', async () => {
  const service = fakeService();
  const w = world({
    send: service.send,
    visibleItems: () => (items, account) =>
      items.filter((item) => account === A || !item.target.startsWith('approval-')),
  });
  const a = device(),
    b = device();
  w.push.subscribe(A, 'session', { endpoint: a.endpoint, keys: a.keys });
  w.push.subscribe(B, 'session', { endpoint: b.endpoint, keys: b.keys });
  const chatId = w.chat('shared', A);
  w.need(chatId, 'approval-1');
  w.need(chatId, 'intent-2');
  await w.push.scan();
  const byEndpoint = Object.fromEntries(
    service.sent.map((s) => [s.endpoint, decrypt(s.request, s.endpoint === a.endpoint ? a : b)]),
  );
  assert.equal(byEndpoint[a.endpoint].asks, 2);
  assert.equal(byEndpoint[b.endpoint].asks, 1);
  assert.match(
    byEndpoint[b.endpoint].url,
    /card=intent-2$/,
    'never a link to an ask they cannot see',
  );
  w.need(chatId, 'approval-3');
  await w.push.scan();
  assert.deepEqual(
    service.sent.slice(2).map((s) => s.endpoint),
    [a.endpoint],
  );
});

test('one notification per item: a rescan, and items already waiting at startup, send nothing; a new item sends once', async () => {
  const service = fakeService();
  const w = world({ send: service.send });
  const d = device();
  w.push.subscribe(A, 'session', { endpoint: d.endpoint, keys: d.keys });
  const chatId = w.chat('c1', A);
  w.need(chatId, 'approval-1');
  w.push.start();
  await w.push.scan();
  assert.equal(service.sent.length, 0, 'already waiting at startup');
  w.need(chatId, 'approval-2');
  await w.push.scan();
  await w.push.scan();
  assert.equal(service.sent.length, 1);
  assert.match(decrypt(service.sent[0]!.request, d).url, /approval-2$/);
  w.push.close();
});

test('a push service that says 404 or 410 loses its subscription; a 500 or a thrown error keeps it and never escapes', async () => {
  const dead = device('fcm.googleapis.com', 'dead'),
    gone = device('fcm.googleapis.com', 'gone'),
    flaky = device('fcm.googleapis.com', 'flaky'),
    fine = device('fcm.googleapis.com', 'fine');
  const status = { dead: 404, gone: 410, flaky: 500, fine: 201 };
  const service = fakeService((request) => ({
    status: status[request.endpoint.split('/').at(-1) as keyof typeof status],
  }));
  const w = world({ send: service.send });
  for (const d of [dead, gone, flaky, fine])
    w.push.subscribe(A, 'session', { endpoint: d.endpoint, keys: d.keys });
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.deepEqual(
    w.push
      .devices(A)
      .map((r) => r.endpoint.split('/').at(-1))
      .sort(),
    ['fine', 'flaky'],
  );
  assert.notEqual(w.push.devices(A).find((r) => r.endpoint.endsWith('fine'))!.lastSuccess, null);
  assert.equal(w.push.devices(A).find((r) => r.endpoint.endsWith('flaky'))!.lastSuccess, null);
  w.push.send = async () => {
    throw 'boom';
  };
  w.need('c1', 'approval-2');
  await assert.doesNotReject(w.push.scan());
});

test('recipients are whoever’s own attention list has the item: a computer approval reaches only its computer’s owner', async () => {
  const service = fakeService();
  const owners = { w1: A };
  const visibleItems: NonNullable<WorldOptions['visibleItems']> = ({ store, privacy }) => {
    new Execution(store.db, {});
    const runtime = {
      store,
      execution: { access: { account: (id: keyof typeof owners) => owners[id] } },
    };
    return (items, account) =>
      filterAttention({ chats: [], items, received: [], unread: [] }, privacy, account, runtime)
        .items;
  };
  const w = world({ send: service.send, visibleItems });
  const a = device(),
    b = device(),
    outsider = device();
  w.push.subscribe(A, 'session', { endpoint: a.endpoint, keys: a.keys });
  w.push.subscribe(B, 'session', { endpoint: b.endpoint, keys: b.keys });
  w.push.subscribe('account:carol', 'session', {
    endpoint: outsider.endpoint,
    keys: outsider.keys,
  });
  const shared = w.chat('shared', A);
  w.privacy.groups = {
    groupOfChat: (id) => (id === shared ? 'room' : null),
    people: () => [A, B],
    bots: () => [w.bot.id],
    backingChats: () => new Map([[shared, 'room']]),
    listFor: (account) => ([A, B].includes(account) ? [{ id: 'room' }] : []),
  };
  w.store.db
    .prepare(
      'INSERT INTO execution_jobs(id,requestKey,botId,chatId,input,requirements,status,reason,workerId,deadline,created,updated,result) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(
      'job-1',
      'k1',
      w.bot.id,
      shared,
      '{}',
      '{}',
      'queued',
      '',
      'w1',
      Date.now() + 1e6,
      1,
      1,
      '{}',
    );
  w.store.db
    .prepare(
      'INSERT INTO execution_approvals(id,jobId,generation,workerId,fingerprint,payload,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?)',
    )
    .run(
      'ap1',
      'job-1',
      1,
      'w1',
      'f',
      JSON.stringify({ deadline: Date.now() + 1e6 }),
      'pending',
      1,
      1,
    );
  w.need(shared, 'approval-ap1');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((s) => s.endpoint),
    [a.endpoint],
    'only the computer’s owner, not B, not an outsider',
  );
  w.need(shared, 'intent-5');
  await w.push.scan();
  assert.deepEqual(
    service.sent
      .slice(1)
      .map((s) => s.endpoint)
      .sort(),
    [a.endpoint, b.endpoint].sort(),
    'B sees the room and hears of what is not the computer owner’s alone',
  );
  w.push.visibleItems = () => {
    throw new Error('boom');
  };
  w.need(shared, 'intent-6');
  await w.push.scan();
  assert.equal(service.sent.length, 3);
});

test('an item is claimed before any device is tried, so a failed delivery is not announced again', async () => {
  const service = fakeService(() => ({ status: 503 }));
  const w = world({ send: service.send });
  const d = device();
  w.push.subscribe(A, 'session', { endpoint: d.endpoint, keys: d.keys });
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  await w.push.scan();
  assert.equal(
    service.sent.length,
    1,
    'one attempt for the item, and the rescan does not try again',
  );
  assert.equal(w.push.devices(A).length, 1, 'a transient failure keeps the subscription');
});

test('a dead push deletes only the subscription row it was sent to, not a newer row for the same endpoint', async () => {
  const before = device('fcm.googleapis.com', 'shared'),
    after = device('fcm.googleapis.com', 'shared');
  let w: ReturnType<typeof world>;
  const service = fakeService(() => {
    w.push.subscribe(B, 'session', { endpoint: after.endpoint, keys: after.keys });
    return { status: 410 };
  });
  w = world({ send: service.send });
  w.push.subscribe(A, 'session', { endpoint: before.endpoint, keys: before.keys });
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.equal(service.sent.length, 1);
  assert.deepEqual(
    w.push.devices(B).map((r) => r.endpoint),
    [after.endpoint],
    'B’s subscription survives A’s failed push',
  );
});

const rowsOf = (db: DatabaseSync) =>
  db
    .prepare(
      'SELECT endpoint, account, sessionContext, p256dh, auth, legacyUntil FROM push_subscriptions ORDER BY endpoint',
    )
    .all()
    .map((row) => ({ ...row }));

test('a web push row whose sign-in has ended or expired gets nothing and goes at its first send', async () => {
  const live = new Set(['live', 'expired', 'revoked-before-write']);
  const service = fakeService();
  const w = world({ send: service.send, sessionActive: (context) => live.has(context) });
  const kept = device(),
    expired = device(),
    raced = device();
  w.push.subscribe(A, 'live', { endpoint: kept.endpoint, keys: kept.keys });
  w.push.subscribe(A, 'expired', { endpoint: expired.endpoint, keys: expired.keys });
  live.delete('expired');
  live.delete('revoked-before-write');
  w.push.subscribe(A, 'revoked-before-write', { endpoint: raced.endpoint, keys: raced.keys });
  assert.equal(w.push.devices(A).length, 3, 'the subscribe that lost the race saved its row');

  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((entry) => entry.endpoint),
    [kept.endpoint],
  );
  assert.deepEqual(
    w.push.devices(A).map((row) => row.endpoint),
    [kept.endpoint],
  );

  w.push.subscribe(A, 'expired', { endpoint: expired.endpoint, keys: expired.keys });
  service.sent.length = 0;
  assert.deepEqual(await w.push.test(A, expired.endpoint), { delivered: false });
  assert.deepEqual(service.sent, []);
  assert.deepEqual(
    w.push.devices(A).map((row) => row.endpoint),
    [kept.endpoint],
  );

  w.push.subscribe(A, 'expired', { endpoint: expired.endpoint, keys: expired.keys });
  live.delete('live');
  w.push.presence = { present: () => false };
  assert.equal(await w.push.finished({ chatId: 'c1', rootRunId: 'run-1', account: A }), false);
  assert.deepEqual(service.sent, []);
  assert.deepEqual(w.push.devices(A), []);
});

test('with no way to check a sign-in, a row tied to one is not sent to, and a row from before sign-ins still is', async () => {
  const legacy = device(),
    tied = device();
  const db = legacyTable(legacy);
  const service = fakeService();
  const w = world({ db, send: service.send, sessionActive: null });
  w.push.subscribe(A, 'session-a', { endpoint: tied.endpoint, keys: tied.keys });
  w.need(w.chat('c1', A), 'approval-1');
  await w.push.scan();
  assert.deepEqual(
    service.sent.map((entry) => entry.endpoint),
    [legacy.endpoint],
  );
  assert.equal(w.push.devices(A).length, 2, 'an unchecked row is kept, not judged');
});

test('the quiet renew only refreshes a row of the same account; it never creates one or moves one', () => {
  const { push, db } = world();
  const d = device(),
    later = device('fcm.googleapis.com', d.endpoint.split('/').pop());
  push.subscribe(A, 'a-1', { endpoint: d.endpoint, keys: d.keys });
  push.endSession('a-1');
  assert.deepEqual(
    push.subscribe(B, 'b-1', { endpoint: d.endpoint, keys: d.keys, renew: true }),
    { subscribed: false },
    'A signed out; B on the same browser does not get it',
  );
  assert.deepEqual(rowsOf(db), []);

  push.subscribe(A, 'a-2', { endpoint: d.endpoint, keys: d.keys });
  const before = rowsOf(db);
  assert.deepEqual(push.subscribe(B, 'b-1', { endpoint: d.endpoint, keys: d.keys, renew: true }), {
    subscribed: false,
  });
  assert.deepEqual(rowsOf(db), before, 'A’s row stays A’s');

  assert.deepEqual(
    push.subscribe(A, 'a-3', { endpoint: later.endpoint, keys: later.keys, renew: true }),
    { subscribed: true },
  );
  assert.deepEqual(rowsOf(db), [
    {
      endpoint: d.endpoint,
      account: A,
      sessionContext: 'a-3',
      p256dh: later.keys.p256dh,
      auth: later.keys.auth,
      legacyUntil: null,
    },
  ]);

  const fresh = device();
  assert.deepEqual(
    push.subscribe(A, 'a-3', { endpoint: fresh.endpoint, keys: fresh.keys, renew: true }),
    { subscribed: false },
  );
  assert.equal(rowsOf(db).length, 1, 'a renew with no row inserts nothing');
});

test('a renew after the signing key changed replaces the same account’s old row with the new endpoint', () => {
  const { push, db } = world();
  const old = device(),
    renewed = device(),
    bobs = device();
  push.subscribe(A, 'a-1', { endpoint: old.endpoint, keys: old.keys });
  assert.deepEqual(
    push.subscribe(B, 'b-1', {
      endpoint: bobs.endpoint,
      keys: bobs.keys,
      renew: true,
      previousEndpoint: old.endpoint,
    }),
    { subscribed: false },
  );
  assert.deepEqual(
    rowsOf(db).map((row) => [row.endpoint, row.account]),
    [[old.endpoint, A]],
  );

  assert.deepEqual(
    push.subscribe(A, 'a-2', {
      endpoint: renewed.endpoint,
      keys: renewed.keys,
      renew: true,
      previousEndpoint: old.endpoint,
    }),
    { subscribed: true },
  );
  assert.deepEqual(rowsOf(db), [
    {
      endpoint: renewed.endpoint,
      account: A,
      sessionContext: 'a-2',
      p256dh: renewed.keys.p256dh,
      auth: renewed.keys.auth,
      legacyUntil: null,
    },
  ]);
});

test('a renew claims a row from before sign-ins only for its own account', () => {
  const mine = device(),
    expired = device();
  const db = legacyTable(mine, expired);
  let now = Date.now();
  const { push } = world({ db, now: () => now });
  assert.deepEqual(
    push.subscribe(B, 'b-1', { endpoint: mine.endpoint, keys: mine.keys, renew: true }),
    { subscribed: false },
  );
  assert.deepEqual(
    push.subscribe(A, 'a-1', { endpoint: mine.endpoint, keys: mine.keys, renew: true }),
    { subscribed: true },
  );
  assert.deepEqual(
    rowsOf(db).find((row) => row.endpoint === mine.endpoint),
    {
      endpoint: mine.endpoint,
      account: A,
      sessionContext: 'a-1',
      p256dh: mine.keys.p256dh,
      auth: mine.keys.auth,
      legacyUntil: null,
    },
  );
  now += 31 * DAY;
  assert.deepEqual(
    push.subscribe(A, 'a-1', { endpoint: expired.endpoint, keys: expired.keys, renew: true }),
    { subscribed: false },
    'a row past its legacyUntil is not claimed',
  );
});

test('resolved, expired, and read notifications automatically send silent background clears', async () => {
  const cleared: {
    account: string;
    clearedTags?: string[];
    clearedCardIds?: string[];
    clearedChatIds?: string[];
  }[] = [];
  const announced: { account: string; body?: string; expiresAt?: number }[] = [];
  let now = 1_000_000;
  let unread = true;
  const db = new DatabaseSync(':memory:');
  db.exec(
    `CREATE TABLE IF NOT EXISTS push_devices (id TEXT PRIMARY KEY, account TEXT NOT NULL, sessionContext TEXT NOT NULL)`,
  );
  db.prepare(`INSERT INTO push_devices VALUES ('dev-1', ?, 's1')`).run(A);
  const store = new Store(':memory:');
  const privacy = new Privacy(store);
  privacy.migrate();
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Help',
    provider: 'openai',
    model: 'gpt',
  });
  privacy.recordBot(bot.id, A);
  store.addChat('c1', bot.id, 'Desk');
  privacy.recordChat('c1', A);
  const items: AttentionItem[] = [
    {
      id: 'p1',
      chatId: 'c1',
      kind: 'input',
      target: 'policy-p1',
      body: 'Send invoice to Sam',
      expiresAt: now + 5_000,
    },
  ];
  const fakeApns = {
    available: true,
    devices: { rows: () => [{ id: 'dev-1' }] },
    async syncBadges() {},
    async announce(account: string, input: { body?: string; expiresAt?: number }) {
      announced.push({ account, body: input.body, expiresAt: input.expiresAt });
      return true;
    },
    async clearNotifications(
      account: string,
      clear: { clearedTags?: string[]; clearedCardIds?: string[]; clearedChatIds?: string[] },
    ) {
      cleared.push({ account, ...clear });
      return true;
    },
    close() {},
  };
  const push = new Push({
    db,
    secret: SECRET,
    store,
    privacy,
    attention: { pending: () => items },
    bus: new EventBus(),
    presence: { present: () => false },
    apns: fakeApns as unknown as PushOptions['apns'],
    now: () => now,
    sessionActive: () => true,
    hasUnreadReplies: () => unread,
  });

  await push.scan();
  assert.equal(announced.length, 1);
  assert.equal(announced[0]!.body, 'Send invoice to Sam');
  assert.equal(announced[0]!.expiresAt, now + 5_000);
  assert.equal(cleared.length, 0);

  now += 5_000;
  await push.scan();
  assert.equal(cleared.length, 1);
  assert.deepEqual(cleared[0]!.clearedCardIds, ['policy-p1']);

  await push.finished({
    chatId: 'c1',
    rootRunId: 'run-1',
    account: A,
    body: 'Booked your train for 9:15.',
    entryId: '42',
  });
  assert.equal(announced.length, 2);
  assert.equal(announced[1]!.body, 'Booked your train for 9:15.');

  unread = false;
  await push.scan();
  assert.equal(cleared.length, 2);
  assert.deepEqual(cleared[1]!.clearedChatIds, ['c1']);
  push.close();
});
