import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

export const origin = 'http://localhost:4337';
export const ownerLogin = 'owner@example.test';
export const password = 'only-a-test-password-9274';
export const appAgent = 'Botroom/1.0 (iPhone; iOS 27.0)';
export const safariOnMac =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';

export const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(16).toString('base64url'),
  };
}

export async function accessHousehold(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-access-household-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    keySecret: 'test-secret-that-is-long-enough-1234',
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const authPath = join(dir, 'access.sqlite');
  const access = await createAccess({
    path: authPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(url + path, { headers });
  const register = await post(
    '/api/access/register',
    { name: 'Alex', password },
    {
      'tailscale-user-login': ownerLogin,
    },
  );
  if (!register.ok) throw new Error(`Setup failed: ${register.status}`);
  const signIn = async (email = ownerLogin, agent = safariOnMac) => {
    const response = await post(
      '/api/auth/sign-in/email',
      { email, password },
      {
        'user-agent': agent,
      },
    );
    if (!response.ok) throw new Error(`Sign-in failed: ${response.status}`);
    return cookieOf(response);
  };
  const invite = async (ownerCookie: string, email: string) => {
    const made = (await (
      await post('/api/access/invite', { email }, { cookie: ownerCookie })
    ).json()) as { url: string };
    const joined = await post('/api/access/register', {
      invite: new URL(made.url).hash.slice(8),
      name: 'Naledi',
      password,
    });
    if (!joined.ok) throw new Error(`Invite failed: ${joined.status}`);
    return cookieOf(joined);
  };
  return { url, runtime, access, authPath, post, get, signIn, invite };
}
