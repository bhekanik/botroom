import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  accessHousehold,
  appAgent,
  cookieOf,
  ownerLogin,
  pkce,
  safariOnMac,
} from '../support/access-household.ts';

const expired = 'This sign-in link has expired. Try again from the app.';

async function handoff(h: Awaited<ReturnType<typeof accessHousehold>>, sheet: string) {
  const keys = pkce();
  const response = await h.post(
    '/api/auth/app-handoff',
    { challenge: keys.challenge, state: keys.state },
    { cookie: sheet },
  );
  assert.equal(response.status, 200, await response.clone().text());
  const { code } = (await response.json()) as { code: string };
  return { ...keys, code };
}

test('a passkey sheet hands the app one session and ends its own', async (t) => {
  const h = await accessHousehold(t);
  const sheet = await h.signIn();
  const { code, verifier } = await handoff(h, sheet);
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);

  const exchanged = await h.post(
    '/api/auth/app-exchange',
    { code, verifier },
    { 'user-agent': appAgent },
  );
  assert.equal(exchanged.status, 200, await exchanged.clone().text());
  const body = (await exchanged.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ['user']);
  assert.deepEqual(Object.keys(body.user as object).sort(), ['email', 'id', 'name']);
  assert.equal((body.user as { email: string }).email, ownerLogin);
  const app = cookieOf(exchanged);
  assert.match(app, /botroom\.session_token=/);
  assert.match(exchanged.headers.get('set-cookie')!, /HttpOnly/i);

  const signedIn = (await (await h.get('/api/access', { cookie: app })).json()) as {
    user: { email: string } | null;
    recentSignIn: boolean;
  };
  assert.equal(signedIn.user?.email, ownerLogin);
  assert.equal(signedIn.recentSignIn, true);
  const left = (await (await h.get('/api/access', { cookie: sheet })).json()) as {
    user: unknown;
  };
  assert.equal(left.user, null, 'The sheet’s own session ends at redemption.');

  const db = new DatabaseSync(h.authPath, { readOnly: true });
  t.after(() => db.close());
  const agents = db.prepare('SELECT userAgent FROM session').all() as { userAgent: string }[];
  const names = agents.map((row) => row.userAgent);
  assert.ok(names.includes(appAgent), 'The new session carries the app’s user agent.');
  assert.ok(!names.includes(safariOnMac), 'No second web session stays behind.');
});

test('a code works once, and a second try gets the plain sentence', async (t) => {
  const h = await accessHousehold(t);
  const { code, verifier } = await handoff(h, await h.signIn());
  assert.equal((await h.post('/api/auth/app-exchange', { code, verifier })).status, 200);
  const again = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(again.status, 400);
  assert.deepEqual(await again.json(), { message: expired });
  assert.equal(again.headers.getSetCookie().length, 0);
});

test('a wrong verifier burns the code and makes no session', async (t) => {
  const h = await accessHousehold(t);
  const sheet = await h.signIn();
  const { code, verifier } = await handoff(h, sheet);
  const wrong = await h.post('/api/auth/app-exchange', { code, verifier: pkce().verifier });
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { message: expired });
  assert.equal(wrong.headers.getSetCookie().length, 0);
  const late = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(late.status, 400, 'The code is gone after a wrong verifier.');
  assert.equal(
    ((await (await h.get('/api/access', { cookie: sheet })).json()) as { user: unknown }).user !==
      null,
    true,
    'A refused code leaves the sheet’s session alone.',
  );
});

test('a code expires after 60 seconds', async (t) => {
  const h = await accessHousehold(t);
  const { code, verifier } = await handoff(h, await h.signIn());
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(61_000);
  const response = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: expired });
});

test('a code for an account that no longer exists makes no session', async (t) => {
  const h = await accessHousehold(t);
  const { code, verifier } = await handoff(h, await h.signIn());
  const db = new DatabaseSync(h.authPath);
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('DELETE FROM user WHERE email=?').run(ownerLogin);
  const response = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(response.status, 400);
  assert.equal(response.headers.getSetCookie().length, 0);
});

test('a code for a sheet whose session already ended makes no session', async (t) => {
  const h = await accessHousehold(t);
  const sheet = await h.signIn();
  const { code, verifier } = await handoff(h, sheet);
  assert.equal((await h.post('/api/auth/sign-out', {}, { cookie: sheet })).status, 200);
  const response = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: expired });
});

test('a handoff needs a signed-in sheet and a well-formed challenge', async (t) => {
  const h = await accessHousehold(t);
  const keys = pkce();
  const anonymous = await h.post('/api/auth/app-handoff', {
    challenge: keys.challenge,
    state: keys.state,
  });
  assert.equal(anonymous.status, 401);
  const sheet = await h.signIn();
  for (const challenge of ['short', keys.challenge + '=', 'x'.repeat(43) + '!']) {
    const refused = await h.post(
      '/api/auth/app-handoff',
      { challenge, state: keys.state },
      { cookie: sheet },
    );
    assert.equal(refused.status, 400, challenge);
  }
  const noOrigin = await fetch(h.url + '/api/auth/app-handoff', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: sheet },
    body: JSON.stringify({ challenge: keys.challenge, state: keys.state }),
  });
  assert.equal(noOrigin.status, 403, 'A cookie POST without Origin is refused.');
});

test('the store keeps only a digest of the code and nothing of the verifier', async (t) => {
  const h = await accessHousehold(t);
  const { code, verifier, challenge } = await handoff(h, await h.signIn());
  const db = new DatabaseSync(h.authPath, { readOnly: true });
  t.after(() => db.close());
  const rows = db.prepare('SELECT * FROM app_handoff').all() as Record<string, unknown>[];
  assert.equal(rows.length, 1);
  const stored = JSON.stringify(rows);
  assert.ok(!stored.includes(code));
  assert.ok(!stored.includes(verifier));
  assert.ok(stored.includes(createHash('sha256').update(code).digest('hex')));
  assert.ok(stored.includes(challenge));
  assert.equal((await h.post('/api/auth/app-exchange', { code, verifier })).status, 200);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM app_handoff').get() as { n: number }).n, 0);
});

test('exchanges are rate-limited like sign-in', async (t) => {
  const h = await accessHousehold(t);
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++)
    statuses.push(
      (
        await h.post('/api/auth/app-exchange', {
          code: 'x'.repeat(43),
          verifier: pkce().verifier,
        })
      ).status,
    );
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
});

const stale = 'This sign-in took too long. Close this and try again from the app.';

test('a sign-in older than two minutes cannot hand off, so it cannot make a fresh session', async (t) => {
  const h = await accessHousehold(t);
  const old = await h.signIn();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(20 * 86_400_000);
  const token = { name: 'Script', scopes: ['read'], days: 1 };
  const before = await h.post('/api/v1/tokens', token, { cookie: old });
  assert.equal(before.status, 403);
  const keys = pkce();
  const refused = await h.post(
    '/api/auth/app-handoff',
    { challenge: keys.challenge, state: keys.state },
    { cookie: old },
  );
  assert.equal(refused.status, 403);
  assert.deepEqual(await refused.json(), { message: stale });
  const db = new DatabaseSync(h.authPath, { readOnly: true });
  t.after(() => db.close());
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM app_handoff').get() as { n: number }).n, 0);

  const fresh = await h.signIn();
  t.mock.timers.tick(2 * 60_000 + 1);
  const late = await h.post(
    '/api/auth/app-handoff',
    { challenge: keys.challenge, state: keys.state },
    { cookie: fresh },
  );
  assert.equal(late.status, 403, 'A sheet sign-in is seconds old; two minutes is the limit.');
});

test('the app’s session keeps the sheet’s sign-in time, so a hand-off never makes it fresher', async (t) => {
  const h = await accessHousehold(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const sheet = await h.signIn();
  t.mock.timers.tick(90_000);
  const { code, verifier } = await handoff(h, sheet);
  const exchanged = await h.post('/api/auth/app-exchange', { code, verifier });
  assert.equal(exchanged.status, 200);
  const app = cookieOf(exchanged);
  const recent = async () =>
    ((await (await h.get('/api/access', { cookie: app })).json()) as { recentSignIn: boolean })
      .recentSignIn;
  assert.equal(await recent(), true);
  t.mock.timers.tick(3 * 60_000 + 30_000);
  assert.equal(await recent(), false, 'Five minutes from the passkey, not from the exchange.');
  const token = await h.post(
    '/api/v1/tokens',
    { name: 'Script', scopes: ['read'], days: 1 },
    { cookie: app },
  );
  assert.equal(token.status, 403);
});

test('a verifier outside RFC 7636’s 43 to 128 characters burns the code', async (t) => {
  const h = await accessHousehold(t);
  const sheet = await h.signIn();
  for (const verifier of ['a'.repeat(42), 'a'.repeat(129), 'a'.repeat(42) + '/']) {
    const made = await h.post(
      '/api/auth/app-handoff',
      { challenge: createHash('sha256').update(verifier).digest('base64url'), state: 's' },
      { cookie: sheet },
    );
    const { code } = (await made.json()) as { code: string };
    const response = await h.post('/api/auth/app-exchange', { code, verifier });
    assert.equal(response.status, 400, verifier);
    assert.deepEqual(await response.json(), { message: expired });
  }
});

test('hand-offs are rate-limited like sign-in', async (t) => {
  const h = await accessHousehold(t);
  const sheet = await h.signIn();
  const keys = pkce();
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++)
    statuses.push(
      (
        await h.post(
          '/api/auth/app-handoff',
          { challenge: keys.challenge, state: keys.state },
          { cookie: sheet },
        )
      ).status,
    );
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});
