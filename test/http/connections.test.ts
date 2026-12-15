import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../server/store/store.ts';
import {
  ConnectionSettings,
  connectionOrigin,
  deploymentConnection,
} from '../../server/http/connections.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { Execution } from '../../server/execution/execution.ts';
import { fake } from '../support/fake.ts';
import type { DeepPartial } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { AccessOptions } from '../../server/access/index.ts';
import type { ConnectionMode } from '../../server/http/connections.ts';

const owner = { owner: true, accountId: 'owner-id' };
const deployment: { mode: ConnectionMode; origin: string } = {
  mode: 'https',
  origin: 'https://workspace.example.test',
};
const bootstrap = 'synthetic-bootstrap-only-0123456789abcdef';
const password = 'synthetic-password-only-746213';
const ownerLogin = 'operator@example.test';
const secret = 'synthetic-auth-secret-only-0123456789abcdef';
const cookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

test('deployment defaults generic HTTPS origins to token setup and .ts.net origins to tailscale', () => {
  assert.deepEqual(deploymentConnection({}), {
    host: '127.0.0.1',
    port: 4310,
    origin: 'http://localhost:4310',
    mode: 'local',
    setupMode: 'local',
  });
  const env = { BOTROOM_PUBLIC_ORIGIN: 'https://another-owner.example.test:9443' };
  const inferredHttps = deploymentConnection(env);
  assert.equal(inferredHttps.mode, 'https');
  assert.equal(inferredHttps.setupMode, 'token');
  const inferredTs = deploymentConnection({
    BOTROOM_PUBLIC_ORIGIN: 'https://host.tailnet.ts.net:8443',
  });
  assert.equal(inferredTs.mode, 'tailscale');
  assert.equal(inferredTs.setupMode, 'tailscale');
  const explicitTs = deploymentConnection({ ...env, BOTROOM_CONNECTION_MODE: 'tailscale' });
  assert.equal(explicitTs.mode, 'tailscale');
  assert.equal(explicitTs.setupMode, 'tailscale');
  const https = deploymentConnection({ ...env, BOTROOM_CONNECTION_MODE: 'https' });
  assert.equal(https.origin, env.BOTROOM_PUBLIC_ORIGIN);
  assert.equal(https.setupMode, 'token');
  assert.equal(
    deploymentConnection({
      ...env,
      BOTROOM_CONNECTION_MODE: 'https',
      BOTROOM_SETUP_MODE: 'disabled',
    }).setupMode,
    'disabled',
  );
  assert.equal(connectionOrigin('http://[::1]:4310'), 'http://[::1]:4310');
  for (const invalid of [
    { HOST: '0.0.0.0' },
    { HOST: '192.168.1.5' },
    { PORT: '0' },
    { PORT: '65536' },
    { PORT: '1.5' },
    { BOTROOM_CONNECTION_MODE: 'funnel' },
    { BOTROOM_CONNECTION_MODE: 'https' },
    { ...env, BOTROOM_CONNECTION_MODE: 'local' },
    { ...env, BOTROOM_CONNECTION_MODE: 'https', BOTROOM_SETUP_MODE: 'local' },
    { ...env, BOTROOM_CONNECTION_MODE: 'https', BOTROOM_SETUP_MODE: 'tailscale' },
    { ...env, BOTROOM_SETUP_MODE: 'anyone' },
  ])
    assert.throws(() => deploymentConnection(invalid));
  for (const value of [
    'http://remote.example',
    'file:///etc/passwd',
    'https://user:secret@example.test',
    'https://example.test/path',
    'https://example.test/?token=secret',
    'https://example.test/#secret',
    null,
    {},
  ])
    assert.throws(() => connectionOrigin(value));
});

test('the connection reports the mode in force and the addresses, and no setup secret', (t) => {
  const workerOrigin = 'https://workers.example.test';
  const store = new Store(':memory:');
  t.after(() => store.close());
  const settings = new ConnectionSettings(store, {
    ...deployment,
    origins: [deployment.origin, workerOrigin],
    workerOrigin,
    setupToken: bootstrap,
  } as ConstructorParameters<typeof ConnectionSettings>[1]);
  assert.deepEqual(settings.inspect(), {
    effectiveMode: 'https',
    origin: deployment.origin,
    origins: [deployment.origin, workerOrigin],
    workerOrigin,
  });
  const withWebhook = new ConnectionSettings(store, {
    ...deployment,
    origins: [deployment.origin, workerOrigin],
    workerOrigin,
    webhookOrigin: 'https://webhooks.example.test',
  });
  assert.deepEqual(withWebhook.inspect(), {
    effectiveMode: 'https',
    origin: deployment.origin,
    origins: [deployment.origin, workerOrigin],
    workerOrigin,
    webhookOrigin: 'https://webhooks.example.test',
  });
  assert.doesNotMatch(JSON.stringify(settings.inspect()), /synthetic-bootstrap/);
});

let sharedFixture: ReturnType<typeof buildHttpFixture> | null = null;
async function httpFixture() {
  sharedFixture ??= buildHttpFixture();
  return sharedFixture;
}
after(async () => {
  if (sharedFixture) await (await sharedFixture).close();
});
async function buildHttpFixture() {
  const store = new Store(':memory:');
  const connections = new ConnectionSettings(store, deployment);
  const origin = 'http://localhost:4310';
  const access = await createAccess({
    path: ':memory:',
    origin,
    secret,
    ownerLogin,
    setupMode: 'token',
    setupToken: bootstrap,
  });
  const server = createHttpServer(
    fake<HttpRuntime>({ connections, snapshot: async () => ({}) } as DeepPartial<HttpRuntime>),
    { access, publicOrigin: origin },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    store.close();
  };
  const request = (
    path: string,
    input?: unknown,
    session = '',
    headers: Record<string, string> = {},
  ) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        origin,
        ...(input === undefined ? {} : { 'content-type': 'application/json' }),
        ...(session ? { cookie: session } : {}),
        ...headers,
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  return { request, store, access, connections, close, ownerSession: null as string | null };
}

test('non-Tailscale bootstrap needs an out-of-band token; it is neither a session nor reopened after setup', async (t) => {
  const f = await httpFixture();
  const input = { name: 'Another owner', password };
  assert.equal((await f.request('/api/access/register', input)).status, 403);
  assert.equal(
    (await f.request('/api/access/register', input, '', { 'tailscale-user-login': ownerLogin }))
      .status,
    403,
  );
  assert.equal(
    (
      await f.request('/api/access/register', input, '', {
        'x-botroom-setup-token': bootstrap + '-wrong',
      })
    ).status,
    403,
  );
  const remote = await f.access.handle({
    pathname: '/api/access/register',
    method: 'POST',
    address: '192.0.2.8',
    headers: { 'x-botroom-setup-token': bootstrap },
    input,
  });
  assert.equal(remote.status, 403);
  const attempts = await Promise.all(
    [1, 2].map(() =>
      f.request('/api/access/register', input, '', { 'x-botroom-setup-token': bootstrap }),
    ),
  );
  assert.deepEqual(attempts.map((value) => value.status).sort(), [200, 403]);
  const session = (f.ownerSession = cookie(attempts.find((value) => value.ok)!));
  assert.equal(
    (await f.request('/api/nothing', undefined, '', { 'x-botroom-setup-token': bootstrap })).status,
    401,
  );
  assert.equal((await f.request('/api/nothing', undefined, session)).status, 404);
  const login = await f.request('/api/auth/sign-in/email', { email: ownerLogin, password });
  assert.equal(login.status, 200);
  const state = await (
    await f.request('/api/access', undefined, session, { 'x-botroom-setup-token': bootstrap })
  ).json();
  assert.equal(state.setupRequired, false);
  assert.equal(state.setup, false);
  assert.equal(state.setupEmail, null);
});

test('disabled setup and unsafe local/token configurations fail closed', async () => {
  for (const extra of [
    { setupMode: 'invalid' },
    { setupMode: 'token' },
    { setupMode: 'token', setupToken: 'short' },
    { setupMode: 'local', origin: 'https://public.example.test' },
  ]) {
    await assert.rejects(
      createAccess({
        path: ':memory:',
        origin: 'http://localhost:4310',
        secret,
        ownerLogin,
        ...(extra as Partial<AccessOptions>),
      }),
    );
  }
  const access = await createAccess({
    path: ':memory:',
    origin: 'http://localhost:4310',
    secret,
    ownerLogin,
    setupMode: 'disabled',
  });
  try {
    const response = await access.handle({
      pathname: '/api/access/register',
      method: 'POST',
      headers: { 'tailscale-user-login': ownerLogin, 'x-botroom-setup-token': bootstrap },
      address: '127.0.0.1',
      input: { name: 'Forged', password },
    });
    assert.equal(response.status, 403);
  } finally {
    await access.close();
  }
});
