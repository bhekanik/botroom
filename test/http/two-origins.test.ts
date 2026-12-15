import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { Store } from '../../server/store/store.ts';
import {
  ConnectionSettings,
  deploymentConnection,
  deploymentOrigins,
  extraOrigins,
} from '../../server/http/connections.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { DeepPartial } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { HttpRuntime } from '../../server/entry/index.ts';

type Cbor = Buffer | string | number | Map<Cbor, Cbor> | { [key: string]: Cbor };
type Hooks = { after(fn: () => unknown): void };
type TestRuntime = { connections: ConnectionSettings; enrolled: { name: string }[] } & HttpRuntime;
type Workspace = Awaited<ReturnType<typeof fixture>> & {
  created: Response;
  owner: string;
  closers: (() => unknown)[];
};

const A = 'https://botroom.example.test';
const B = 'https://vps.tail-example.ts.net:8443';
const ownerLogin = 'owner@example.test';
const secret = 'disposable-test-secret-0123456789abcdef';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const hostOf = (origin: string) => new URL(origin).host;
const b64 = (buffer: Buffer) => Buffer.from(buffer).toString('base64url');

function cbor(value: Cbor): Buffer {
  const head = (major: number, n: number) =>
    n < 24
      ? Buffer.from([(major << 5) | n])
      : n < 256
        ? Buffer.from([(major << 5) | 24, n])
        : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') {
    const raw = Buffer.from(value);
    return Buffer.concat([head(3, raw.length), raw]);
  }
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  const entries = value instanceof Map ? [...value] : Object.entries(value);
  return Buffer.concat([
    head(5, entries.length),
    ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)]),
  ]);
}
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialId = randomBytes(16);
  const rpIdHash = (origin: string) =>
    createHash('sha256').update(new URL(origin).hostname).digest();
  const counter = (n: number) => {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(n);
    return out;
  };
  return {
    id: b64(credentialId),
    register({ challenge }: { challenge: string }, origin: string) {
      const cose = cbor(
        new Map<Cbor, Cbor>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x!, 'base64url')],
          [-3, Buffer.from(jwk.y!, 'base64url')],
        ]),
      );
      const authData = Buffer.concat([
        rpIdHash(origin),
        Buffer.from([0x45]),
        counter(0),
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        cose,
      ]);
      const clientData = Buffer.from(
        JSON.stringify({ type: 'webauthn.create', challenge, origin }),
      );
      return {
        id: this.id,
        rawId: this.id,
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64(clientData),
          attestationObject: b64(cbor({ fmt: 'none', attStmt: {}, authData })),
          transports: ['internal'],
        },
      };
    },
    assert(
      { challenge }: { challenge: string },
      { origin, rp = origin }: { origin: string; rp?: string },
    ) {
      const authData = Buffer.concat([rpIdHash(rp), Buffer.from([0x05]), counter(1)]);
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin }));
      const signature = sign(
        'sha256',
        Buffer.concat([authData, createHash('sha256').update(clientData).digest()]),
        privateKey,
      );
      return {
        id: this.id,
        rawId: this.id,
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64(clientData),
          authenticatorData: b64(authData),
          signature: b64(signature),
          userHandle: null,
        },
      };
    },
  };
}

function send(
  url: string,
  {
    method = 'GET',
    headers = {},
    body,
  }: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const out = new Headers();
        for (const [name, value] of Object.entries(res.headers))
          for (const v of Array.isArray(value) ? value : [value]) out.append(name, v!);
        resolve(
          new Response(res.statusCode === 204 ? null : Buffer.concat(chunks), {
            status: res.statusCode,
            headers: out,
          }),
        );
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function fixture(
  t: Hooks,
  { withRuntime = false, path = ':memory:' }: { withRuntime?: boolean; path?: string } = {},
) {
  const access = await createAccess({ path, origin: A, extraOrigins: [B], secret, ownerLogin });
  let runtime = fake<TestRuntime>({ snapshot: async () => ({ private: true }) });
  if (withRuntime) {
    const store = new Store(':memory:');
    const connections = new ConnectionSettings(store, {
      mode: 'tailscale',
      origin: A,
      origins: [A, B],
      workerOrigin: B,
    });
    const enrolled: { name: string }[] = [];
    runtime = fake<TestRuntime>({
      store,
      connections,
      snapshot: async () => ({ private: true }),
      execution: {
        createEnrollment: () => ({
          code: 'one-use-code',
          expires: Date.now() + 600_000,
          access: 'ask',
          notice: 'n',
        }),
        enroll: (input) => {
          enrolled.push(input);
          return { workerId: 'w1', token: 'x' } as unknown as ReturnType<
            HttpRuntime['execution']['enroll']
          >;
        },
      },
    } as DeepPartial<TestRuntime>);
    runtime.enrolled = enrolled;
    t.after(() => store.close());
  }
  const server = createHttpServer(runtime, { access, publicOrigin: A, extraOrigins: [B] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (
    at: string,
    pathname: string,
    input?: unknown,
    cookie = '',
    headers: Record<string, string> = {},
  ) =>
    send(url + pathname, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        host: hostOf(at),
        ...(input === undefined ? {} : { 'content-type': 'application/json', origin: at }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  const setup = () =>
    request(A, '/api/access/register', { name: 'Owner', password }, '', {
      'tailscale-user-login': ownerLogin,
    });
  return { access, request, setup, runtime, url };
}

let shared: Promise<Workspace> | null = null;
async function workspace() {
  shared ??= (async () => {
    const closers: (() => unknown)[] = [];
    const f = (await fixture({ after: (fn) => closers.push(fn) })) as Awaited<
      ReturnType<typeof fixture>
    > & { created: Response; owner: string };
    f.created = await f.setup();
    f.owner = cookies(f.created);
    return { ...f, closers };
  })();
  return shared;
}
after(async () => {
  if (shared) for (const close of (await shared).closers) await close();
});

test('EXTRA_ORIGINS: HTTPS (or loopback) origins only, written exactly, with no credentials, path or prototype keys', () => {
  assert.deepEqual(extraOrigins(undefined, A), []);
  assert.deepEqual(extraOrigins('', A), []);
  assert.deepEqual(extraOrigins(`${B}, http://localhost:4310 ,${A},${B}`, A), [
    B,
    'http://localhost:4310',
  ]);
  for (const bad of [
    'http://remote.example',
    'https://user:pw@example.test',
    'https://example.test/path',
    'https://example.test/?a=1',
    'https://example.test/#x',
    'https://Example.test',
    'https://example.test/',
    'ftp://example.test',
    'example.test',
    'constructor',
    '__proto__',
    'hasOwnProperty',
    'toString',
    '[object Object]',
    `${B},constructor`,
    `${B};${A}`,
  ]) {
    assert.throws(() => extraOrigins(bad, A), undefined as unknown as RegExp, bad);
  }
  assert.throws(() =>
    extraOrigins(Array.from({ length: 9 }, (_, i) => `https://h${i}.example.test`).join(','), A),
  );
  assert.throws(() => extraOrigins({}, A));
  assert.throws(() => extraOrigins(['https://a.example.test'], A));
});

test('computers connect to the primary unless a worker origin is set, and only to an address the app answers on', () => {
  const unset = deploymentOrigins({}, A);
  assert.deepEqual(unset, { origins: [A], workerOrigin: A });
  assert.deepEqual(deploymentOrigins({ BOTROOM_EXTRA_ORIGINS: B }, A), {
    origins: [A, B],
    workerOrigin: A,
  });
  assert.deepEqual(deploymentOrigins({ BOTROOM_EXTRA_ORIGINS: B, BOTROOM_WORKER_ORIGIN: B }, A), {
    origins: [A, B],
    workerOrigin: B,
  });
  assert.throws(() => deploymentOrigins({ BOTROOM_WORKER_ORIGIN: B }, A));
  assert.throws(() => deploymentOrigins({ BOTROOM_WORKER_ORIGIN: 'http://remote.example' }, A));
  const before = deploymentConnection({ BOTROOM_PUBLIC_ORIGIN: A });
  assert.deepEqual(
    deploymentConnection({
      BOTROOM_PUBLIC_ORIGIN: A,
      BOTROOM_EXTRA_ORIGINS: B,
      BOTROOM_WORKER_ORIGIN: B,
    }),
    before,
  );
});

test('each address gets its own passkey relying party, and an unlisted Host or Origin gets no authentication', async (t) => {
  const f = await workspace();
  for (const at of [A, B]) {
    const options = await (
      await f.request(at, '/api/auth/passkey/generate-authenticate-options')
    ).json();
    assert.equal(options.rpId, new URL(at).hostname);
    assert.equal(options.userVerification, 'required');
  }
  for (const host of [
    'botroom.example.test.evil.example',
    'evil.example',
    'botroom.example.test:8443',
    'vps.tail-example.ts.net',
    'vps.tail-example.ts.net:8443.evil.example',
    'botroom.example.test.',
    '127.0.0.1',
    'localhost',
    'constructor',
  ]) {
    for (const pathname of ['/api/access', '/api/auth/passkey/generate-authenticate-options']) {
      assert.ok(
        [400, 403].includes((await f.request(A, pathname, undefined, '', { host })).status),
        `${host} ${pathname}`,
      );
    }
  }
  assert.equal(
    (await f.request(A, '/api/access', undefined, '', { host: 'BOTROOM.EXAMPLE.TEST' })).status,
    200,
  );
  const owner = f.owner;
  assert.equal((await f.request(A, '/api/nothing', undefined, owner)).status, 404);
  assert.equal(
    (await f.request(A, '/api/nothing', undefined, owner, { host: 'evil.example' })).status,
    401,
  );
  assert.equal(
    (
      await f.request(A, '/api/nothing', undefined, owner, {
        host: 'botroom.example.test.evil.example',
      })
    ).status,
    401,
  );
});

test('the Origin check accepts both addresses and nothing else: not null, not a case, slash or port variant, not another site', async (t) => {
  const f = await workspace();
  const owner = f.owner;
  const path = '/api/access/invite',
    body = { email: 'second@example.test' };
  assert.equal((await f.request(A, path, body, owner)).status, 200);
  assert.equal((await f.request(B, path, body, owner)).status, 200);
  for (const origin of [
    'null',
    '',
    'https://BOTROOM.example.test',
    `${A}/`,
    `${A}:443`,
    'http://botroom.example.test',
    'https://botroom.example.test.evil.example',
    'https://evil.example',
    'https://vps.tail-example.ts.net',
    'constructor',
    '*',
  ]) {
    assert.equal(
      (await f.request(A, path, body, owner, { origin })).status,
      403,
      `Origin: ${JSON.stringify(origin)}`,
    );
  }
  assert.equal((await f.request(B, path, body, owner, { origin: A })).status, 403);
  assert.equal((await f.request(A, path, body, owner, { origin: B })).status, 403);
  assert.equal(
    (
      await f.request(A, '/api/auth/sign-in/email', { email: ownerLogin, password }, '', {
        origin: B,
      })
    ).status,
    403,
  );
  assert.equal(
    (await f.request(A, path, body, owner, { 'sec-fetch-site': 'cross-site' })).status,
    403,
  );
});

test('cookies are host-only and Secure on each address, and an unknown Host never receives a session', async (t) => {
  const f = await workspace();
  for (const at of [A, B]) {
    const response = await f.request(at, '/api/auth/sign-in/email', {
      email: ownerLogin,
      password: 'x'.repeat(12),
    });
    assert.notEqual(response.status, 403);
  }
  const created = f.created;
  const session = created.headers.getSetCookie().find((value) => /session_token/.test(value));
  assert.ok(session, 'setup sets a session cookie');
  assert.match(session, /HttpOnly/i);
  assert.match(session, /Secure/i);
  assert.match(session, /SameSite=Strict/i);
  assert.doesNotMatch(session, /Domain=/i, 'a host-only cookie is never sent to the other address');
  const signIn = await f.request(B, '/api/auth/sign-in/email', { email: ownerLogin, password });
  assert.equal(signIn.status, 200);
  const other = signIn.headers.getSetCookie().find((value) => /session_token/.test(value));
  assert.doesNotMatch(other!, /Domain=/i);
  assert.match(other!, /Secure/i);
  assert.equal((await f.request(B, '/api/nothing', undefined, cookies(signIn))).status, 404);
  assert.equal(
    (await f.request(B, '/api/nothing', undefined, cookies(signIn), { host: 'evil.example' }))
      .status,
    401,
  );
  const refused = await f.request(
    A,
    '/api/auth/sign-in/email',
    { email: ownerLogin, password },
    '',
    { host: 'evil.example' },
  );
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.getSetCookie().length, 0);
  const invite = await (
    await f.request(B, '/api/access/invite', { email: 'second@example.test' }, cookies(signIn))
  ).json();
  assert.ok(invite.url.startsWith(B + '/#invite='));
});

test('a passkey made on one address signs in there, is listed with its domain, and cannot be replayed on the other', async (t) => {
  const f = await workspace();
  const owner = f.owner;
  const key = authenticator();

  const registration = await f.request(
    B,
    '/api/auth/passkey/generate-register-options',
    undefined,
    owner,
  );
  assert.equal(registration.status, 200);
  const options = await registration.json();
  assert.equal(options.rp.id, new URL(B).hostname);
  const registered = await f.request(
    B,
    '/api/auth/passkey/verify-registration',
    { response: key.register(options, B), name: 'Test key' },
    owner + '; ' + cookies(registration),
  );
  assert.equal(registered.status, 200, await registered.clone().text());
  const listed = await (
    await f.request(B, '/api/auth/passkey/list-user-passkeys', undefined, owner)
  ).json();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].name, 'Test key');
  assert.equal(listed[0].origin, B);
  assert.equal(
    (await (await f.request(A, '/api/auth/passkey/list-user-passkeys', undefined, owner)).json())[0]
      .origin,
    B,
    'same person, same list, on either address',
  );

  const good = await f.request(B, '/api/auth/passkey/generate-authenticate-options');
  const signedIn = await f.request(
    B,
    '/api/auth/passkey/verify-authentication',
    { response: key.assert(await good.clone().json(), { origin: B }) },
    cookies(good),
  );
  assert.equal(signedIn.status, 200, await signedIn.clone().text());
  assert.equal((await f.request(B, '/api/nothing', undefined, cookies(signedIn))).status, 404);

  const challenge = await f.request(A, '/api/auth/passkey/generate-authenticate-options');
  assert.equal((await challenge.clone().json()).rpId, new URL(A).hostname);
  const replay = await f.request(
    A,
    '/api/auth/passkey/verify-authentication',
    { response: key.assert(await challenge.clone().json(), { origin: B, rp: B }) },
    cookies(challenge),
  );
  assert.equal(replay.ok, false);
  const wrongRp = await f.request(
    A,
    '/api/auth/passkey/verify-authentication',
    {
      response: key.assert(
        await (await f.request(A, '/api/auth/passkey/generate-authenticate-options')).json(),
        { origin: A, rp: B },
      ),
    },
    '',
  );
  assert.equal(wrongRp.ok, false);
  assert.equal((await f.request(A, '/api/nothing', undefined, cookies(replay))).status, 401);

  const second = authenticator();
  const registrationA = await f.request(
    A,
    '/api/auth/passkey/generate-register-options',
    undefined,
    owner,
  );
  const optionsA = await registrationA.json();
  assert.equal(optionsA.rp.id, new URL(A).hostname);
  assert.equal(
    (
      await f.request(
        A,
        '/api/auth/passkey/verify-registration',
        { response: second.register(optionsA, A), name: 'Home key' },
        owner + '; ' + cookies(registrationA),
      )
    ).status,
    200,
  );
  const both = await (
    await f.request(A, '/api/auth/passkey/list-user-passkeys', undefined, owner)
  ).json();
  assert.deepEqual(
    both.map((item: { name: string; origin: string }) => [item.name, item.origin]).sort(),
    [
      ['Home key', A],
      ['Test key', B],
    ],
  );
  assert.equal(
    (
      await f.request(
        A,
        '/api/auth/passkey/delete-passkey',
        { id: both.find((item: { name: string }) => item.name === 'Home key').id },
        owner,
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (
      await (await f.request(A, '/api/auth/passkey/list-user-passkeys', undefined, owner)).json()
    ).map((item: { origin: string }) => item.origin),
    [B],
  );
});

test('the settings name the address computers use, and computers can enrol from the tailnet address', async (t) => {
  const f = await fixture(t, { withRuntime: true });
  const owner = cookies(await f.setup());
  const view = f.runtime.connections.inspect();
  assert.deepEqual(view.origins, [A, B]);
  assert.equal(view.workerOrigin, B);
  assert.equal(view.origin, A);
  const enrolled = await send(`${f.url}/api/worker/enroll`, {
    method: 'POST',
    headers: { host: hostOf(B), 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'one-use-code', name: 'MacBook' }),
  });
  assert.equal(enrolled.status, 201);
  assert.equal(f.runtime.enrolled[0]!.name, 'MacBook');
  const browserLike = await send(`${f.url}/api/worker/enroll`, {
    method: 'POST',
    headers: {
      host: hostOf(B),
      origin: 'https://evil.example',
      'content-type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(browserLike.status, 403);
});
