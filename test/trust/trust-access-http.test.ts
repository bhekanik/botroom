import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { TRUST_OPERATIONS } from '../../contracts/schemas/operations.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

const origin = 'http://localhost:4331';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-trust-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    keySecret: 'test-secret-that-is-long-enough-1234',
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const access = await createAccess({
    path: join(dir, 'access.sqlite'),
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
  const call = async (
    path: string,
    {
      json,
      auth = {},
      method,
    }: { json?: unknown; auth?: Record<string, string>; method?: string } = {},
  ) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...auth,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body:
        text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    };
  };
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
        body: JSON.stringify({ name: 'Alex', password }),
      }),
    ),
  };
  const invite = (
    await call('/api/access/invite', { json: { email: 'naledi@example.test' }, auth: owner })
  ).body;
  const naledi = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          invite: new URL(invite.url).hash.slice(8),
          name: 'Naledi',
          password,
        }),
      }),
    ),
  };
  const token = async () => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7 },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string, auth: Record<string, string> = owner) =>
    (await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth })).body
      .data;
  return { call, owner, naledi, token, make, runtime };
}

const grant = (botId: string, extra = {}) => ({
  botId,
  sink: 'net.read',
  scope: { hosts: ['api.example.com'], methods: ['GET', 'HEAD'] },
  dataClass: 'private',
  expiresAt: Date.now() + 60_000,
  ...extra,
});
const rule = (botId: string) => ({
  scope: 'bot',
  botId,
  action: 'file_write',
  decision: 'deny',
  workspaceId: 'scratch',
  pathPrefix: 'private',
});

test('a session grants, reads and revokes a capability and changes the policy; the account that does not own the bot can change none of it', async (t) => {
  const h = await household(t);
  const alpha = await h.make('Alpha');

  const granted = await h.call('/api/v1/trust/capabilities', {
    json: grant(alpha.id),
    auth: h.owner,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  assert.match(granted.body.data.capability.id, /^cap_/);
  assert.equal(
    (
      await h.call('/api/v1/trust/capabilities', {
        json: grant(alpha.id, { sink: 'file.write' }),
        auth: h.owner,
      })
    ).status,
    400,
    'a sink the contract does not know is refused',
  );
  assert.equal(
    (await h.call('/api/v1/trust/capabilities', { json: grant(alpha.id), auth: h.naledi })).status,
    403,
    'only the bot’s owner grants',
  );
  const read = (await h.call('/api/v1/trust', { auth: h.owner })).body.data;
  assert.deepEqual(
    read.capabilities.map((row: { id: string }) => row.id),
    [granted.body.data.capability.id],
  );
  assert.deepEqual(
    (await h.call('/api/v1/trust', { auth: h.naledi })).body.data.capabilities,
    [],
    'another account’s grants stay its own',
  );

  const id = granted.body.data.capability.id;
  assert.equal(
    (await h.call(`/api/v1/trust/capabilities/${id}/revoke`, { json: {}, auth: h.naledi })).status,
    403,
  );
  assert.deepEqual(
    (await h.call(`/api/v1/trust/capabilities/${id}/revoke`, { json: {}, auth: h.owner })).body.data
      .capabilities,
    [],
  );

  const policy = h.runtime.policy;
  assert.equal(
    (
      await h.call('/api/v1/policy/rules', {
        json: { rule: rule(alpha.id), expectedRevision: policy.revision },
        auth: h.naledi,
      })
    ).status,
    404,
    'a bot the caller cannot see reads as absent',
  );
  const saved = await h.call('/api/v1/policy/rules', {
    json: { rule: rule(alpha.id), expectedRevision: policy.revision },
    auth: h.owner,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.rules.length, 1);
  assert.equal(
    (
      await h.call('/api/v1/policy/rules', {
        json: { rule: rule(alpha.id), expectedRevision: 0 },
        auth: h.owner,
      })
    ).status,
    400,
    'a stale revision refuses',
  );
  const tested = await h.call('/api/v1/policy/test', {
    json: {
      botId: alpha.id,
      effect: { action: 'file_write', workspaceId: 'scratch', path: 'private/a' },
    },
    auth: h.owner,
  });
  assert.equal(tested.body.data.decision, 'deny');
  assert.equal(
    (
      await h.call('/api/v1/policy/test', {
        json: {
          botId: alpha.id,
          effect: { action: 'file_write', workspaceId: 'scratch', path: 'a' },
        },
        auth: h.naledi,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/policy/rules/${saved.body.data.savedRuleId}/revoke`, {
        json: { expectedRevision: policy.revision },
        auth: h.naledi,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/policy/rules/${saved.body.data.savedRuleId}/revoke`, {
        json: { expectedRevision: policy.revision },
        auth: h.owner,
      })
    ).body.data.rules.length,
    0,
  );
  assert.equal(
    (
      await h.call('/api/v1/policy/auto-review', {
        json: { enabled: false, expectedRevision: policy.revision },
        auth: h.naledi,
      })
    ).status,
    403,
    'auto-review is the workspace owner’s',
  );
  assert.equal(
    (
      await h.call('/api/v1/policy/auto-review', {
        json: { enabled: false, expectedRevision: policy.revision },
        auth: h.owner,
      })
    ).body.data.autoReview,
    false,
  );

  const enrol = await h.call('/api/v1/computers/enrollments', {
    json: { capabilities: [], botIds: ['*'], access: 'ask' },
    auth: h.owner,
  });
  const mac = h.runtime.execution.enroll({ code: enrol.body.data.code, name: 'Mac' });
  const lost = {
    botId: alpha.id,
    workspaceId: 'scratch',
    action: 'read',
    expectedRevision: policy.revision,
  };
  assert.equal(
    (
      await h.call(`/api/v1/computers/${mac.workerId}/access-grants/revoke`, {
        json: lost,
        auth: h.naledi,
      })
    ).status,
    403,
  );
});

test('no token reaches an operation that changes a grant, a rule, a credential, a setting or a token, however wide its scopes', async (t) => {
  const h = await household(t);
  const auth = await h.token();
  const none = {};
  const operations: [string, string, unknown?][] = [
    ['GET', '/api/v1/trust'],
    ['GET', '/api/v1/trust/computers'],
    ['POST', '/api/v1/trust/capabilities', grant('b')],
    ['POST', '/api/v1/trust/capabilities/c/revoke', none],
    ['POST', '/api/v1/policy/rules', { rule: rule('b'), expectedRevision: 0 }],
    ['POST', '/api/v1/policy/rules/r/revoke', { expectedRevision: 0 }],
    ['POST', '/api/v1/policy/auto-review', { enabled: false, expectedRevision: 0 }],
    ['POST', '/api/v1/policy/test', { botId: 'b', effect: {} }],
    ['POST', '/api/v1/policy-cards/c/decision', { fingerprint: 'x', decision: 'allow' }],
    ['POST', '/api/v1/policy-cards/c/narrow', { fingerprint: 'x', workspaceId: 's', path: 'p' }],
    [
      'POST',
      '/api/v1/computers/w/access-grants/revoke',
      { botId: 'b', workspaceId: 's', action: 'read', expectedRevision: 0 },
    ],
    ['GET', '/api/v1/vault'],
    ['POST', '/api/v1/vault/secrets', { name: 'a', label: 'a', values: { value: 'v' } }],
    ['POST', '/api/v1/vault/secrets/a/update', { allBots: true }],
    ['POST', '/api/v1/vault/secrets/a/replace', { values: { value: 'v' } }],
    ['POST', '/api/v1/vault/secrets/a/delete', none],
    [
      'POST',
      '/api/v1/credential-requests/r/answer',
      { chatId: 'c', fingerprint: 'x', actionId: 'a', action: 'cancel' },
    ],
    ['GET', '/api/v1/tokens'],
    ['POST', '/api/v1/tokens', { name: 'x', scopes: ['read'], days: 7 }],
    ['POST', '/api/v1/tokens/t/revoke', none],
    ['GET', '/api/v1/account/sessions'],
    ['POST', `/api/v1/account/sessions/${'a'.repeat(64)}/revoke`, none],
  ];
  assert.equal(operations.length, TRUST_OPERATIONS.length, 'every operation of the slice is tried');
  for (const [method, path, json] of operations) {
    const refused = await h.call(path, { method, ...(json === undefined ? {} : { json }), auth });
    assert.equal(refused.status, 403, `${method} ${path}`);
    assert.equal(refused.body.error.code, 'operation_denied');
  }
  assert.equal(
    (await h.call('/api/v1/tokens', { auth: h.owner })).body.data.tokens.length,
    1,
    'the token survived all of that',
  );
});
