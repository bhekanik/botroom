import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scriptedConversationModels as scripted } from '../fixtures/curl-conversation-models.ts';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { runConversationJourney } from '../../ops/release/conversation-journey.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Server } from 'node:http';

const script = fileURLToPath(new URL('../../scripts/examples/conversation.sh', import.meta.url));
const have = ['bash', 'curl', 'jq'].every(
  (tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0,
);
const ownerLogin = 'owner@example.test',
  password = 'only-a-test-password-9274';

async function coordinator(t: TestContext, models = scripted()) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-journey-'));
  const listener = createServer();
  let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined,
    access: Awaited<ReturnType<typeof createAccess>> | undefined,
    server: Server | undefined;
  t.after(async () => {
    listener.closeAllConnections();
    if (listener.listening) await new Promise((resolve) => listener.close(resolve));
    if (server) await new Promise((resolve) => server!.close(resolve));
    await access?.close();
    await runtime?.close();
    await rm(dir, { recursive: true, force: true });
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  access = await createAccess({
    path: join(dir, 'access.sqlite'),
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const before = process.env.BOTROOM_SERVE_WEB;
  process.env.BOTROOM_SERVE_WEB = '0';
  server = createHttpServer(runtime, { access, publicOrigin: origin });
  if (before === undefined) delete process.env.BOTROOM_SERVE_WEB;
  else process.env.BOTROOM_SERVE_WEB = before;
  listener.on('request', (req, res) => server.emit('request', req, res));
  const register = await fetch(origin + '/api/access/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
    body: JSON.stringify({ name: 'Test account', password }),
  });
  assert.equal(register.status, 200);
  return { runtime, access, origin };
}

test(
  'the curl conversation passes against a coordinator with no web app, and leaves no token and no bot behind',
  { skip: !have && 'needs bash, curl and jq', timeout: 120_000 },
  async (t) => {
    const c = await coordinator(t);
    c.runtime.store.db
      .prepare('INSERT OR REPLACE INTO model_settings (key, value) VALUES (?, ?)')
      .run('new_bot', JSON.stringify({ provider: 'openai', model: 'missing' }));
    await assert.rejects(
      runConversationJourney({ origin: c.origin, email: ownerLogin, password, script }),
      /default model for new bots/,
    );
    const result = await runConversationJourney({
      botModel: { provider: 'openai', model: 'gpt-4.1' },
      origin: c.origin,
      email: ownerLogin,
      password,
      script,
    });
    t.diagnostic(`\n${result.output}`);
    assert.equal(result.status, 'passed', result.output);
    assert.equal(result.steps, 13);
    assert.deepEqual(result.cleanup, []);
    assert.deepEqual(
      c.runtime.store.bots().filter((bot) => bot.name.startsWith('Release journey')),
      [],
      'the throwaway bot is deleted',
    );
    const session = await fetch(c.origin + '/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: c.origin },
      body: JSON.stringify({ email: ownerLogin, password }),
    });
    const cookie = session.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    assert.deepEqual(
      (await (await fetch(c.origin + '/api/v1/tokens', { headers: { cookie } })).json()).data
        .tokens,
      [],
      'the one-hour token is revoked',
    );
  },
);

test(
  'a refused model request fails the journey with the reason a person would see',
  { skip: !have && 'needs bash, curl and jq', timeout: 120_000 },
  async (t) => {
    const models = scripted();
    models.streamSimple = () => {
      throw new Error('Your overall monthly limit of $1.00 is used up.');
    };
    const c = await coordinator(t, models);
    const result = await runConversationJourney({
      botModel: { provider: 'openai', model: 'gpt-4.1' },
      origin: c.origin,
      email: ownerLogin,
      password,
      script,
    });
    assert.equal(result.status, 'failed');
    assert.match(
      result.reason!,
      /the run ended as failed: .*overall monthly limit of \$1\.00 is used up/,
    );
    assert.deepEqual(result.cleanup, []);
  },
);
