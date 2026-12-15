import test from 'node:test';
import assert from 'node:assert/strict';
import { readOnlySession } from '../../server/access/sessions.ts';
import { createECDH, createHash, createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { accessHousehold, appAgent, safariOnMac } from '../support/access-household.ts';
import { sessionLabel } from '../../server/access/index.ts';

type Summary = {
  id: string;
  current: boolean;
  label: string;
  createdAt: number;
  lastActiveAt: number;
  push: boolean;
};

async function list(h: Awaited<ReturnType<typeof accessHousehold>>, cookie: string) {
  const response = await h.get('/api/v1/account/sessions', { cookie });
  assert.equal(response.status, 200, await response.clone().text());
  return ((await response.json()) as { data: { sessions: Summary[] } }).data.sessions;
}

const revoke = (h: Awaited<ReturnType<typeof accessHousehold>>, cookie: string, id: string) =>
  h.post(`/api/v1/account/sessions/${encodeURIComponent(id)}/revoke`, {}, { cookie });

test('the device list holds only the caller’s own sign-ins, named from their user agent', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const phone = await h.signIn(undefined, appAgent);
  const mac = await h.signIn(undefined, 'Botroom/1.0 (Mac; macOS 27.0)');
  const naledi = await h.invite(web, 'naledi@example.test');

  const mine = await list(h, web);
  assert.equal(mine.length, 4, 'Setup, the browser, the iPhone and the Mac.');
  assert.deepEqual(
    mine.filter((row) => row.current).map((row) => row.label),
    ['Mac · Safari'],
  );
  assert.ok(mine.some((row) => row.label === 'iPhone · Botroom app'));
  assert.ok(mine.some((row) => row.label === 'Mac · Botroom app'));
  for (const row of mine) {
    assert.match(row.id, /^[a-f0-9]{64}$/);
    assert.ok(row.createdAt > 0 && row.lastActiveAt >= row.createdAt);
    assert.equal(row.push, false);
    assert.ok(!JSON.stringify(row).includes('Mozilla'), 'The raw user agent stays on the server.');
  }
  const theirs = await list(h, naledi);
  assert.equal(theirs.length, 1);
  assert.ok(!mine.some((row) => row.id === theirs[0]!.id));
  assert.ok(phone && mac);
});

test('signing out another device ends that sign-in and its push row', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn(undefined, safariOnMac);
  const phone = await h.signIn(undefined, appAgent);
  const target = (await list(h, phone)).find((row) => row.current)!;
  h.runtime.devices!.register('owner', target.id, {
    token: 'a'.repeat(64),
    bundleId: 'com.example.botroom',
    platform: 'ios',
    environment: 'production',
    appBuild: '1',
  });
  assert.equal((await list(h, web)).find((row) => row.id === target.id)?.push, true);

  const revoked = await revoke(h, web, target.id);
  assert.equal(revoked.status, 200, await revoked.clone().text());
  assert.deepEqual(((await revoked.json()) as { data: unknown }).data, { revoked: true });
  assert.equal((await h.get('/api/v1/account/sessions', { cookie: phone })).status, 401);
  assert.equal(h.runtime.devices!.rows('owner').length, 0);
  assert.ok(!(await list(h, web)).some((row) => row.id === target.id));
});

test('another account’s sign-in and an unknown id are not revoked', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const naledi = await h.invite(web, 'naledi@example.test');
  const theirs = (await list(h, naledi))[0]!;
  const foreign = await revoke(h, web, theirs.id);
  assert.equal(foreign.status, 200);
  assert.deepEqual(((await foreign.json()) as { data: unknown }).data, { revoked: false });
  assert.deepEqual(
    ((await (await revoke(h, web, 'f'.repeat(64))).json()) as { data: unknown }).data,
    { revoked: false },
  );
  assert.equal((await list(h, naledi)).length, 1);
});

test('this device signs out with Sign out, not from the list', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const current = (await list(h, web)).find((row) => row.current)!;
  const refused = await revoke(h, web, current.id);
  assert.equal(refused.status, 400);
  const body = (await refused.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'invalid_input');
  assert.equal(body.error.message, 'Use Sign out to sign out this device.');
  assert.equal((await h.get('/api/v1/account/sessions', { cookie: web })).status, 200);
});

test('a personal token cannot read or revoke sign-ins', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const made = (await (
    await h.post(
      '/api/v1/tokens',
      { name: 'Script', scopes: ['read', 'chat'], days: 1 },
      {
        cookie: web,
      },
    )
  ).json()) as { data: { token: string } };
  const bearer = { authorization: `Bearer ${made.data.token}` };
  assert.equal((await h.get('/api/v1/account/sessions', bearer)).status, 403);
  const id = (await list(h, web))[0]!.id;
  assert.equal(
    (
      await fetch(`${h.url}/api/v1/account/sessions/${id}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: '{}',
      })
    ).status,
    403,
  );
});

test('a sign-in is named from its user agent, never with made-up words', () => {
  assert.equal(sessionLabel(appAgent), 'iPhone · Botroom app');
  assert.equal(sessionLabel('Botroom/2.0 (Mac; macOS 27.1)'), 'Mac · Botroom app');
  assert.equal(sessionLabel(safariOnMac), 'Mac · Safari');
  assert.equal(
    sessionLabel(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0',
    ),
    'Windows · Edge',
  );
  assert.equal(sessionLabel(''), 'Unknown device');
  assert.equal(sessionLabel('curl/8.7.1'), 'Unknown device');
  assert.equal(sessionLabel('SomeTool (Linux x86_64)'), 'Linux');
});

const contextOf = (id: string) => createHash('sha256').update(id).digest('hex');

test('an expired sign-in is not listed, not revoked and not active', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  await h.signIn(undefined, appAgent);
  const db = new DatabaseSync(h.authPath);
  t.after(() => db.close());
  const phone = db.prepare('SELECT id, expiresAt FROM session WHERE userAgent=?').get(appAgent) as {
    id: string;
    expiresAt: unknown;
  };
  assert.equal(typeof phone.expiresAt, 'string', 'Better Auth stores expiresAt as ISO text.');
  assert.equal(h.access.sessionActive(contextOf(phone.id), 'owner'), true);
  db.prepare('UPDATE session SET expiresAt=? WHERE id=?').run(
    new Date(Date.now() - 60_000).toISOString(),
    phone.id,
  );
  assert.ok(!(await list(h, web)).some((row) => row.id === contextOf(phone.id)));
  const revoked = await revoke(h, web, contextOf(phone.id));
  assert.deepEqual(((await revoked.json()) as { data: unknown }).data, { revoked: false });
  assert.equal(h.access.sessionActive(contextOf(phone.id), 'owner'), false);
});

test('signing out another device closes its live event stream at once', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const phone = await h.signIn(undefined, appAgent);
  const target = (await list(h, phone)).find((row) => row.current)!;
  const stream = await h.get('/api/v1/events', { cookie: phone });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  const ended = (async () => {
    try {
      for (;;) if ((await reader.read()).done) return true;
    } catch {
      return true;
    }
  })();
  assert.equal((await revoke(h, web, target.id)).status, 200);
  let timer: NodeJS.Timeout | undefined;
  const closed = await Promise.race([
    ended,
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), 1000);
    }),
  ]);
  clearTimeout(timer);
  assert.equal(closed, true, 'The stream ends within a second; its ping is a minute away.');
});

const browserPush = (name: string) => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/send/${name}`,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
};

test('signing out a browser removes its web push subscription and the list shows it', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const other = await h.signIn(undefined, safariOnMac);
  const subscribe = async (cookie: string, name: string) => {
    const response = await h.post('/api/v1/push/subscriptions', browserPush(name), { cookie });
    assert.equal(response.status, 200, await response.clone().text());
  };
  await subscribe(web, 'this-browser');
  await subscribe(other, 'other-browser');
  const target = (await list(h, other)).find((row) => row.current)!;
  const listed = await list(h, web);
  assert.equal(listed.find((row) => row.id === target.id)?.push, true);
  assert.equal(listed.find((row) => row.current)?.push, true);
  const endpoints = () =>
    (
      h.runtime.store.db.prepare('SELECT endpoint FROM push_subscriptions').all() as {
        endpoint: string;
      }[]
    ).map((row) => row.endpoint.split('/').pop());

  assert.equal((await revoke(h, web, target.id)).status, 200);
  assert.deepEqual(endpoints(), ['this-browser']);
  assert.equal((await h.post('/api/auth/sign-out', {}, { cookie: web })).status, 200);
  assert.deepEqual(endpoints(), []);
});

test('a browser subscribed before sign-ins owned subscriptions moves to the sign-in that registers it again, and signing that out stops it', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const browser = browserPush('kept-from-before');
  const db = h.runtime.store.db;
  db.prepare(
    'INSERT INTO push_subscriptions(endpoint,account,sessionContext,p256dh,auth,label,created,lastSuccess,legacyUntil) VALUES (?,?,NULL,?,?,?,?,NULL,?)',
  ).run(
    browser.endpoint,
    'owner',
    browser.keys.p256dh,
    browser.keys.auth,
    'Mac · Safari',
    1,
    Date.now() + 1000,
  );
  const rows = () =>
    db.prepare('SELECT endpoint, sessionContext, legacyUntil FROM push_subscriptions').all() as {
      endpoint: string;
      sessionContext: string | null;
      legacyUntil: number | null;
    }[];

  const response = await h.post('/api/v1/push/subscriptions', browser, { cookie: web });
  assert.equal(response.status, 200, await response.clone().text());
  const [row] = rows();
  assert.equal(rows().length, 1);
  assert.equal(row!.endpoint, browser.endpoint);
  assert.notEqual(row!.sessionContext, null);
  assert.equal(row!.legacyUntil, null);
  const current = (await list(h, web)).find((session) => session.current)!;
  assert.equal(current.push, true);

  assert.equal((await h.post('/api/auth/sign-out', {}, { cookie: web })).status, 200);
  assert.deepEqual(rows(), []);
});

test('a browser whose sign-in expired gets no web push, and its row goes at the first send', async (t) => {
  const h = await accessHousehold(t);
  const web = await h.signIn();
  const browser = browserPush('expires');
  const response = await h.post('/api/v1/push/subscriptions', browser, { cookie: web });
  assert.deepEqual(((await response.json()) as { data: unknown }).data, { subscribed: true });
  const sent: string[] = [];
  h.runtime.push.send = async (subscription) => {
    sent.push(subscription.endpoint);
  };
  const context = (await list(h, web)).find((row) => row.current)!.id;
  const db = new DatabaseSync(h.authPath);
  t.after(() => db.close());
  const session = (db.prepare('SELECT id FROM session').all() as { id: string }[]).find(
    (row) => contextOf(row.id) === context,
  )!;
  db.prepare('UPDATE session SET expiresAt=? WHERE id=?').run(
    new Date(Date.now() - 60_000).toISOString(),
    session.id,
  );
  assert.equal(h.access.sessionActive(context, 'owner'), false);

  assert.deepEqual(await h.runtime.push.test('owner', browser.endpoint), { delivered: false });
  assert.deepEqual(sent, []);
  assert.deepEqual(h.runtime.store.db.prepare('SELECT endpoint FROM push_subscriptions').all(), []);
});

test('the quiet renew keeps a shared browser’s notifications with the person who turned them on', async (t) => {
  const h = await accessHousehold(t);
  const owner = await h.signIn();
  const naledi = await h.invite(owner, 'naledi@example.test');
  const browser = browserPush('shared-browser');
  const subscribe = async (cookie: string, body: unknown) => {
    const response = await h.post('/api/v1/push/subscriptions', body, { cookie });
    assert.equal(response.status, 200, await response.clone().text());
    return ((await response.json()) as { data: { subscribed: boolean } }).data;
  };
  const rows = () =>
    h.runtime.store.db.prepare('SELECT endpoint, account FROM push_subscriptions').all() as {
      endpoint: string;
      account: string;
    }[];

  assert.deepEqual(await subscribe(owner, browser), { subscribed: true });
  const ownerAccount = rows()[0]!.account;
  assert.deepEqual(await subscribe(naledi, { ...browser, renew: true }), { subscribed: false });
  assert.deepEqual(
    rows().map((row) => row.account),
    [ownerAccount],
  );

  assert.equal((await h.post('/api/auth/sign-out', {}, { cookie: owner })).status, 200);
  assert.deepEqual(rows(), []);
  assert.deepEqual(await subscribe(naledi, { ...browser, renew: true }), { subscribed: false });
  assert.deepEqual(rows(), [], 'the next person on the browser does not get it quietly');

  assert.deepEqual(await subscribe(naledi, browser), { subscribed: true });
  assert.notEqual(rows()[0]!.account, ownerAccount, 'Turn on still takes the browser over');

  const refused = await h.post(
    '/api/v1/push/subscriptions',
    { ...browser, previousEndpoint: browser.endpoint },
    { cookie: naledi },
  );
  assert.equal(refused.status, 400, 'an old endpoint only comes with a renew');
});

test('readOnlySession verifies live signed cookies and rejects expired or bad ones without touching SQLite', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL); CREATE TABLE session (id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, userId TEXT NOT NULL, createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL)',
  );
  const now = 10_000;
  const secret = 'test-signing-secret';
  const sign = (token: string) =>
    encodeURIComponent(`${token}.${createHmac('sha256', secret).update(token).digest('base64')}`);
  db.prepare('INSERT INTO user (id, name, email) VALUES (?, ?, ?)').run(
    'u1',
    'Owner',
    'owner@example.test',
  );
  db.prepare(
    'INSERT INTO session (id, token, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)',
  ).run('s-exp', 'expired-tok', 'u1', now - 5_000, now - 1);
  db.prepare(
    'INSERT INTO session (id, token, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)',
  ).run('s-live', 'live-tok', 'u1', now - 5_000, now + 60_000);
  const totalChanges = () => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  const before = totalChanges();
  assert.equal(
    readOnlySession(
      db,
      new Headers({ cookie: `botroom.session_token=${sign('expired-tok')}` }),
      secret,
      'botroom.session_token',
      now,
    ),
    null,
  );
  assert.deepEqual(
    readOnlySession(
      db,
      new Headers({ cookie: `botroom.session_token=${sign('live-tok')}` }),
      secret,
      'botroom.session_token',
      now,
    ),
    {
      session: { id: 's-live', createdAt: now - 5_000 },
      user: { id: 'u1', name: 'Owner', email: 'owner@example.test' },
    },
  );
  assert.equal(
    readOnlySession(
      db,
      new Headers({ cookie: `botroom.session_token=${sign('live-tok')}` }),
      'wrong-secret',
      'botroom.session_token',
      now,
    ),
    null,
  );
  assert.equal(
    readOnlySession(
      db,
      new Headers({
        cookie: `botroom.session_token=${encodeURIComponent(`live-tok.${'é'.repeat(43)}=`)}`,
      }),
      secret,
      'botroom.session_token',
      now,
    ),
    null,
  );
  assert.equal(
    readOnlySession(
      db,
      new Headers({
        cookie: `__Secure-botroom.session_token=${sign('expired-tok')}; botroom.session_token=${sign('live-tok')}`,
      }),
      secret,
      '__Secure-botroom.session_token',
      now,
    ),
    null,
  );
  assert.equal(totalChanges(), before);
  assert.equal(
    (
      db.prepare('SELECT COUNT(*) AS n FROM session WHERE token=?').get('expired-tok') as {
        n: number;
      }
    ).n,
    1,
  );
});

test('readOnly identity verifies a real Better Auth cookie without renewing or deleting sessions', async (t) => {
  const h = await accessHousehold(t);
  const cookie = await h.signIn();
  const db = new DatabaseSync(h.authPath);
  t.after(() => db.close());
  const sessionRow = db
    .prepare('SELECT id, updatedAt, expiresAt FROM session ORDER BY createdAt DESC LIMIT 1')
    .get() as {
    id: string;
    updatedAt: string;
    expiresAt: string;
  };
  const oldUpdated = new Date(Date.now() - 3 * 86400_000).toISOString();
  db.prepare('UPDATE session SET updatedAt=? WHERE id=?').run(oldUpdated, sessionRow.id);
  const live = await h.access.identity({ cookie }, { readOnly: true });
  assert.ok(live);
  assert.equal(live.owner, true);
  assert.equal(
    (
      db.prepare('SELECT updatedAt FROM session WHERE id=?').get(sessionRow.id) as {
        updatedAt: string;
      }
    ).updatedAt,
    oldUpdated,
  );
  db.prepare('UPDATE session SET expiresAt=? WHERE id=?').run(
    new Date(Date.now() - 60_000).toISOString(),
    sessionRow.id,
  );
  assert.equal(await h.access.identity({ cookie }, { readOnly: true }), null);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM session WHERE id=?').get(sessionRow.id) as { n: number })
      .n,
    1,
  );
});

test('readOnly identity verifies cookies signed with BETTER_AUTH_SECRETS', async (t) => {
  const previous = process.env.BETTER_AUTH_SECRETS;
  process.env.BETTER_AUTH_SECRETS =
    '2:versioned-secret-value-for-better-auth-test-0123456789abcdef';
  t.after(() => {
    if (previous === undefined) delete process.env.BETTER_AUTH_SECRETS;
    else process.env.BETTER_AUTH_SECRETS = previous;
  });
  const h = await accessHousehold(t);
  const cookie = await h.signIn();
  const live = await h.access.identity({ cookie }, { readOnly: true });
  assert.ok(live);
  assert.equal(live.owner, true);
});
