import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess } from '../../server/access/index.ts';
import type { AccessOptions } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { Store } from '../../server/store/store.ts';
import { Automation } from '../../server/work/schedules/automation.ts';
import { SettingCards } from '../../server/conversation/setting-cards.ts';
import { Attention } from '../../server/notifications/attention.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime } from '../../server/entry/index.ts';

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const secret = 'disposable-test-secret-0123456789abcdef';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
async function make(options: Partial<AccessOptions> = {}) {
  const path = join(mkdtempSync(join(tmpdir(), 'botroom-access-test-')), 'access.sqlite');
  let access = await createAccess({ path, origin, secret, ownerLogin, ...options });
  const store = new Store(':memory:');
  const automation = new Automation(store, async () => {});
  const settingCards = new SettingCards(store, automation);
  const attention = new Attention(store, {
    monitor: async () => ({
      entries: [
        {
          id: 'fixture-entry',
          model: [
            { role: 'assistant', content: '👍', timestamp: 1700000000000 },
            { role: 'assistant', content: 'Second reply' },
          ],
        },
      ],
    }),
  });
  const runtime = fake<HttpRuntime>({
    store,
    attention,
    settingCards,
    snapshot: async () => ({ private: true }),
  });
  const server = createHttpServer(runtime, {
    access,
    publicOrigin: origin,
    token: 'obsolete-owner-token',
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await automation.close();
    store.close();
    await rm(join(path, '..'), { recursive: true, force: true });
  };
  const request = (
    pathname: string,
    input?: object | null,
    cookie = '',
    headers: Record<string, string> = {},
  ) =>
    viaV1(url, pathname, {
      method: input ? 'POST' : 'GET',
      headers: {
        ...(input ? { 'content-type': 'application/json', origin } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
  const setup = () =>
    request('/api/access/register', { name: 'Owner', password }, '', {
      'tailscale-user-login': ownerLogin,
    });
  return {
    request,
    setup,
    path,
    store,
    automation,
    settingCards,
    runtime,
    close,
    get access() {
      return access;
    },
  };
}
async function fixture(t: TestContext, options: Partial<AccessOptions> = {}) {
  const f = await make(options);
  t.after(f.close);
  return f;
}
type Workspace = Awaited<ReturnType<typeof make>> & { owner: string; reader: string };
let shared: Promise<Workspace> | null = null;
async function workspace() {
  shared ??= (async () => {
    const f = (await make()) as Workspace;
    f.owner = cookies(await f.setup());
    const invited = await (
      await f.request('/api/access/invite', { email: 'reader@example.test' }, f.owner)
    ).json();
    f.reader = cookies(
      await f.request('/api/access/register', {
        invite: new URL(invited.url).hash.slice(8),
        name: 'Reader',
        password,
      }),
    );
    return f;
  })();
  return shared;
}
after(async () => {
  if (shared) await (await shared).close();
});

test('normal login replaces owner keys, and initial setup requires the exact trusted Serve identity', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request('/api/nothing')).status, 401);
  assert.equal(
    (await f.request('/api/nothing', null, '', { authorization: 'Bearer obsolete-owner-token' }))
      .status,
    401,
  );
  assert.equal((await f.request('/api/access')).status, 200);
  assert.equal((await (await f.request('/api/access')).json()).setup, false);
  assert.equal(
    (await f.request('/api/access/register', { name: 'Intruder', password })).status,
    403,
  );
  assert.equal(
    (
      await f.request('/api/access/register', { name: 'Intruder', password }, '', {
        'tailscale-user-login': 'someone-else@example.test',
      })
    ).status,
    403,
  );
  const nonProxy = await f.access.handle({
    pathname: '/api/access/register',
    method: 'POST',
    headers: { 'tailscale-user-login': ownerLogin },
    address: '100.64.0.7',
    input: { name: 'Intruder', password },
  });
  assert.equal(nonProxy.status, 403);
  assert.equal(
    (await f.request('/api/auth/sign-up/email', { name: 'Intruder', email: ownerLogin, password }))
      .status,
    404,
  );
  assert.equal(
    (
      await f.request('/api/access/register', { name: 'Owner', password: 'short' }, '', {
        'tailscale-user-login': ownerLogin,
      })
    ).status,
    400,
  );
  const created = await f.setup();
  assert.equal(created.status, 200, await created.clone().text());
  const cookie = cookies(created);
  assert.match(cookie, /botroom.session_token=/);
  assert.match(created.headers.get('set-cookie')!, /HttpOnly/i);
  assert.match(created.headers.get('set-cookie')!, /SameSite=Strict/i);
  assert.equal((await f.request('/api/nothing', null, cookie)).status, 404);
  for (const route of ['change-email', 'update-user', 'delete-user']) {
    const refused = await f.request(
      `/api/auth/${route}`,
      { newEmail: 'moved@example.test', name: 'Moved', password },
      cookie,
    );
    assert.equal(refused.status, 404, route);
    assert.deepEqual(await refused.json(), { error: 'Not found.' }, route);
  }
  assert.equal(
    (
      await f.request('/api/access/register', { name: 'Another', password }, '', {
        'tailscale-user-login': ownerLogin,
      })
    ).status,
    403,
  );
  assert.equal(
    (await f.request('/api/auth/sign-in/email', { email: ownerLogin, password: 'wrong-password' }))
      .status,
    401,
  );
  const signedIn = await f.request('/api/auth/sign-in/email', { email: ownerLogin, password });
  assert.equal(signedIn.status, 200);
  const signedCookie = cookies(signedIn);
  const signedOut = await f.request('/api/auth/sign-out', {}, signedCookie);
  assert.equal(signedOut.status, 200);
  assert.equal((await f.request('/api/nothing', null, signedCookie)).status, 401);
  const everyCookie = [created, signedIn, signedOut].flatMap((response) =>
    response.headers.getSetCookie(),
  );
  assert.ok(everyCookie.length >= 3);
  for (const header of everyCookie) assert.doesNotMatch(header, /;\s*Domain=/i);
});

test('one email-bound invitation can add a second shared-workspace account, not a third', async (t) => {
  const f = await fixture(t);
  const owner = cookies(await f.setup());
  assert.equal((await f.request('/api/access/invite', { email: 'wife@example.test' })).status, 403);
  const old = await (
    await f.request('/api/access/invite', { email: 'old@example.test' }, owner)
  ).json();
  const current = await (
    await f.request('/api/access/invite', { email: 'wife@example.test' }, owner)
  ).json();
  const invite = new URL(current.url).hash.slice('#invite='.length);
  assert.equal(
    (
      await f.request('/api/access/invitation', {
        invite: new URL(old.url).hash.slice('#invite='.length),
      })
    ).status,
    403,
  );
  assert.equal((await f.request('/api/access/invitation', { invite: 'invalid' })).status, 403);
  assert.deepEqual(await (await f.request('/api/access/invitation', { invite })).json(), {
    email: 'wife@example.test',
  });
  const attempts = await Promise.all(
    [1, 2].map(() =>
      f.request('/api/access/register', {
        invite,
        name: 'Wife',
        email: 'not-the-invited@example.test',
        password,
      }),
    ),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 403]);
  const wife = cookies(attempts.find((r) => r.ok)!);
  assert.equal((await f.request('/api/nothing', null, wife)).status, 404);
  const info = await (await f.request('/api/access', null, wife)).json();
  assert.equal(info.user.email, 'wife@example.test');
  assert.equal(info.canInvite, false);
  assert.equal(
    (await f.request('/api/access/invite', { email: 'third@example.test' }, wife)).status,
    403,
  );
  assert.equal(
    (await f.request('/api/access/invite', { email: 'third@example.test' }, owner)).status,
    409,
  );
  assert.equal(
    (await f.request('/api/access/register', { invite, name: 'Third', password })).status,
    403,
  );
});

test('Better Auth sessions survive a clean auth-store restart without using legacy cookies', async (t) => {
  const f = await workspace(),
    cookie = f.owner;
  const second = await createAccess({ path: f.path, origin, secret, ownerLogin });
  try {
    assert.equal(await second.authorized({ cookie }), true);
    assert.equal(
      await second.authorized({ cookie: 'botroom_session=9999999999999.forged' }),
      false,
    );
  } finally {
    await second.close();
  }
});

test('passkey registration requires a session and forged or cross-origin assertions cannot authenticate', async (t) => {
  const f = await workspace();
  assert.equal((await f.request('/api/auth/passkey/generate-register-options')).status, 401);
  assert.equal((await f.request('/api/auth/passkey/list-user-passkeys')).status, 401);
  const challenge = await f.request('/api/auth/passkey/generate-authenticate-options');
  assert.equal(challenge.status, 200);
  const options = await challenge.json();
  assert.equal(options.rpId, 'localhost');
  assert.equal(options.userVerification, 'required');
  assert.ok(options.challenge);
  const forged = await f.request(
    '/api/auth/passkey/verify-authentication',
    { response: { id: 'not-a-credential' } },
    cookies(challenge),
  );
  assert.equal(forged.ok, false);
  assert.equal((await f.request('/api/nothing', null, cookies(forged))).status, 401);
  assert.equal(
    (
      await f.request('/api/auth/passkey/verify-authentication', { response: {} }, '', {
        origin: 'https://attacker.example',
      })
    ).status,
    403,
  );
  const owner = f.owner;
  const registration = await f.request('/api/auth/passkey/generate-register-options', null, owner);
  assert.equal(registration.status, 200);
  const registrationOptions = await registration.json();
  assert.equal(registrationOptions.rp.id, 'localhost');
  assert.equal(registrationOptions.authenticatorSelection.userVerification, 'required');
  assert.equal(registrationOptions.authenticatorSelection.residentKey, 'required');
  const rejected = await f.request(
    '/api/auth/passkey/verify-registration',
    { response: { id: 'forged' } },
    owner + '; ' + cookies(registration),
  );
  assert.equal(rejected.ok, false);
  assert.deepEqual(
    await (await f.request('/api/auth/passkey/list-user-passkeys', null, owner)).json(),
    [],
  );
});

test('password changes revoke other sessions and login attempts are rate-limited', async (t) => {
  const f = await workspace(),
    owner = f.owner;
  const other = cookies(
    await f.request('/api/auth/sign-in/email', { email: ownerLogin, password }),
  );
  const changed = await f.request(
    '/api/auth/change-password',
    {
      currentPassword: password,
      newPassword: 'replacement-test-password-7742',
      revokeOtherSessions: true,
    },
    owner,
  );
  assert.equal(changed.status, 200, await changed.clone().text());
  assert.equal((await f.request('/api/nothing', null, other)).status, 401);
  const attempts: number[] = [];
  for (let i = 0; i < 6; i++)
    attempts.push(
      (await f.request('/api/auth/sign-in/email', { email: ownerLogin, password })).status,
    );
  assert.ok(attempts.includes(429), JSON.stringify(attempts));
  assert.equal(attempts.filter((status) => status === 200).length, 0);
});

test('local setup without BOTROOM_OWNER_LOGIN accepts a real owner email and persists ownership across restarts', async (t) => {
  const f = await fixture(t, { ownerLogin: '', setupMode: 'local' });
  const before = await (await f.request('/api/access')).json();
  assert.deepEqual(
    { setupRequired: before.setupRequired, setup: before.setup, setupEmail: before.setupEmail },
    { setupRequired: true, setup: true, setupEmail: null },
  );
  assert.equal(
    (await f.request('/api/access/register', { name: 'BK', password })).status,
    400,
    'missing email is refused',
  );
  const created = await f.request('/api/access/register', {
    name: 'BK',
    email: 'bk@example.com',
    password,
  });
  assert.equal(created.status, 200);
  const ownerCookie = cookies(created);
  const after = await (await f.request('/api/access', null, ownerCookie)).json();
  assert.equal(after.user.email, 'bk@example.com');
  assert.equal(after.canInvite, true);
  assert.equal(after.setupRequired, false);

  const reopened = await createAccess({
    path: f.path,
    origin,
    secret,
    ownerLogin: '',
    setupMode: 'local',
  });
  t.after(() => reopened.close());
  const identity = await reopened.identity({ cookie: ownerCookie });
  assert.equal(identity?.owner, true);
  assert.equal(reopened.people()[0]?.key, 'owner');
  assert.equal(reopened.people()[0]?.email, 'bk@example.com');
});

test('GET /api/access exposes setupMode for every configured setup mode', async (t) => {
  const token = 't'.repeat(40);
  const cases: { options: Partial<AccessOptions>; expectedMode: string; expectedSetup: boolean }[] =
    [
      { options: { setupMode: 'tailscale' }, expectedMode: 'tailscale', expectedSetup: false },
      {
        options: { setupMode: 'local', ownerLogin: '' },
        expectedMode: 'local',
        expectedSetup: true,
      },
      {
        options: { setupMode: 'token', setupToken: token },
        expectedMode: 'token',
        expectedSetup: false,
      },
      { options: { setupMode: 'disabled' }, expectedMode: 'disabled', expectedSetup: false },
    ];
  for (const item of cases) {
    const f = await fixture(t, item.options);
    const info = await (await f.request('/api/access')).json();
    assert.equal(info.setupRequired, true, item.expectedMode);
    assert.equal(info.setupMode, item.expectedMode);
    assert.equal(info.setup, item.expectedSetup, item.expectedMode);
  }
});
