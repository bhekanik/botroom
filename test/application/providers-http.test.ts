import test from 'node:test';
import { parseUsage } from '../../contracts/generated/client.generated.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AddressInfo } from 'node:net';

const origin = 'http://localhost:4332';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-providers-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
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
    const body =
      text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    if (
      response.status === 200 &&
      /^\/api\/v1\/(?:usage(?:\?|$)|budgets$|fixed-costs(?:\/|$))/.test(path)
    )
      parseUsage(body.data);
    return { status: response.status, body };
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
  const token = async (input: object) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string) => {
    const bot = (
      await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth: owner })
    ).body.data;
    const desk = (await call('/api/v1/desks', { json: { botId: bot.id }, auth: owner })).body.data;
    return { bot, chatId: desk.chatId };
  };
  return { call, owner, naledi, token, make, runtime };
}

test('the owner sets a limit and a fixed cost and reads them back; a member sets only their own limit', async (t) => {
  const h = await household(t);
  for (const [path, json] of [
    ['/api/v1/budgets', { source: 'overall', monthlyUsd: 20 }],
    ['/api/v1/fixed-costs', { name: 'Fixture', monthlyUsd: 12 }],
    ['/api/v1/fixed-costs/missing/remove', {}],
  ] satisfies [string, object][])
    assert.equal((await h.call(path, { json })).status, 401, path);
  const set = await h.call('/api/v1/budgets', {
    json: { source: 'overall', monthlyUsd: 40 },
    auth: h.owner,
  });
  assert.deepEqual(
    [set.status, set.body.data.overall.capMicros, set.body.data.owner],
    [200, 40_000_000, true],
  );
  assert.equal(
    (await h.call('/api/v1/usage', { auth: h.owner })).body.data.overall.capMicros,
    40_000_000,
    'the limit is what the next read says',
  );
  assert.equal(
    (
      await h.call('/api/v1/budgets', {
        json: { source: 'overall', monthlyUsd: null },
        auth: h.owner,
      })
    ).body.data.overall.capMicros,
    null,
    'null removes it',
  );
  for (const bad of [
    { source: 'overall', monthlyUsd: -1 },
    { source: 'nonsense', monthlyUsd: 5 },
    { source: 'overall', monthlyUsd: 5, extra: 1 },
    { monthlyUsd: 5 },
  ])
    assert.equal(
      (await h.call('/api/v1/budgets', { json: bad, auth: h.owner })).status,
      400,
      JSON.stringify(bad),
    );

  const added = await h.call('/api/v1/fixed-costs', {
    json: { name: 'Server', monthlyUsd: 12 },
    auth: h.owner,
  });
  assert.deepEqual(
    [
      added.status,
      added.body.data.fixed.map((row: { name: string; monthlyMicros: number }) => [
        row.name,
        row.monthlyMicros,
      ]),
    ],
    [200, [['Server', 12_000_000]]],
  );
  const id = added.body.data.fixed[0].id;
  assert.equal(
    (
      await h.call('/api/v1/fixed-costs', {
        json: { name: 'Server', monthlyUsd: 12 },
        auth: h.naledi,
      })
    ).status,
    403,
    "a fixed cost is the owner's",
  );
  assert.equal(
    (await h.call(`/api/v1/fixed-costs/${id}/remove`, { json: {}, auth: h.naledi })).status,
    403,
  );
  assert.deepEqual(
    (await h.call(`/api/v1/fixed-costs/${id}/remove`, { json: {}, auth: h.owner })).body.data.fixed,
    [],
  );

  const mine = await h.call('/api/v1/budgets', {
    json: { source: 'overall', monthlyUsd: 9 },
    auth: h.naledi,
  });
  assert.deepEqual(
    [mine.status, mine.body.data.overall.capMicros, mine.body.data.owner],
    [200, 9_000_000, false],
  );
  assert.equal(
    (await h.call('/api/v1/usage', { auth: h.owner })).body.data.overall.capMicros,
    null,
    "another person's limit is not the owner's",
  );
  h.runtime.costs.record({
    account: 'owner',
    source: 'speech',
    kind: 'transcription',
    resource: 'groq/whisper',
    quantity: { seconds: 2.5 },
    amountMicros: 5,
    pricing: 'metered',
    at: Date.now(),
  });
  assert.equal(
    (
      await h.call('/api/v1/budgets', {
        json: { source: 'speech', monthlyUsd: null },
        auth: h.owner,
      })
    ).status,
    200,
  );
  assert.equal((await h.call('/api/v1/usage?month=nope', { auth: h.owner })).status, 400);
  assert.equal((await h.call('/api/v1/usage?year=2026', { auth: h.owner })).status, 400);
});

test('the owner chooses models and lends keys; each person keeps their own background and fallback choices', async (t) => {
  const h = await household(t);
  const ranking = await h.call('/api/v1/model-settings/ranking', {
    json: { value: 'curated', expectedRevision: 0 },
    auth: h.owner,
  });
  assert.deepEqual([ranking.status, typeof ranking.body.data.revision], [200, 'number']);
  assert.equal(
    (
      await h.call('/api/v1/model-settings/ranking', {
        json: { value: 'measured', expectedRevision: 0 },
        auth: h.owner,
      })
    ).status,
    400,
    'a stale revision',
  );
  assert.equal(
    (
      await h.call('/api/v1/model-settings/ranking', {
        json: { value: 'curated', expectedRevision: 0 },
        auth: h.naledi,
      })
    ).status,
    403,
    "which models are used is the owner's",
  );
  assert.equal(
    (
      await h.call('/api/v1/model-settings/ranking', {
        json: { value: 'sideways', expectedRevision: ranking.body.data.revision },
        auth: h.owner,
      })
    ).status,
    400,
  );
  const undo = await h.call('/api/v1/model-settings/ranking/undo', {
    json: { id: ranking.body.data.revision, expectedRevision: ranking.body.data.revision },
    auth: h.owner,
  });
  assert.equal(undo.status, 200, JSON.stringify(undo.body));

  const background = await h.call('/api/v1/background-models/dream', {
    json: { value: null, expectedRevision: 0 },
    auth: h.naledi,
  });
  assert.deepEqual([background.status, typeof background.body.data.revision], [200, 'number']);
  assert.equal(
    (
      await h.call('/api/v1/background-models/dream', {
        json: { value: null, expectedRevision: 0 },
        auth: h.naledi,
      })
    ).status,
    400,
    'her own revision moved',
  );
  assert.equal(
    (
      await h.call('/api/v1/background-models/dream', {
        json: { value: null, expectedRevision: 0 },
        auth: h.owner,
      })
    ).status,
    200,
    "the owner's own choice is separate",
  );
  assert.equal(
    (
      await h.call('/api/v1/background-models/nope', {
        json: { value: null, expectedRevision: 0 },
        auth: h.owner,
      })
    ).status,
    400,
  );
  assert.deepEqual(
    (
      await h.call('/api/v1/background-models/dream/undo', {
        json: {
          id: background.body.data.revision,
          expectedRevision: background.body.data.revision,
        },
        auth: h.naledi,
      })
    ).body.data,
    { ok: true },
  );

  const same = await h.call('/api/v1/model-fallback/same-model', {
    json: { sameModel: false, expectedRevision: 0 },
    auth: h.naledi,
  });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(
    (
      await h.call('/api/v1/model-fallback/same-model', {
        json: { sameModel: true, expectedRevision: 0 },
        auth: h.naledi,
      })
    ).status,
    400,
  );
  const fallback = await h.call('/api/v1/model-fallback', {
    json: { models: [], expectedRevision: 0 },
    auth: h.naledi,
  });
  assert.equal(fallback.status, 200, JSON.stringify(fallback.body));
  assert.equal(
    (
      await h.call('/api/v1/model-fallback', {
        json: {
          models: [{ provider: 'openai', model: 'not-offered' }],
          expectedRevision: fallback.body.data.revision ?? 1,
        },
        auth: h.naledi,
      })
    ).status,
    400,
    'a model nobody offers',
  );

  const shared = await h.call('/api/v1/household/sharing', {
    json: { service: 'openrouter', enabled: false },
    auth: h.owner,
  });
  assert.deepEqual(
    [shared.status, shared.body.data],
    [200, { service: 'openrouter', enabled: false }],
  );
  assert.equal(
    (
      await h.call('/api/v1/household/sharing', {
        json: { service: 'openrouter', enabled: true },
        auth: h.naledi,
      })
    ).status,
    403,
    "lending keys is the owner's",
  );
  assert.equal(
    (
      await h.call('/api/v1/providers/openrouter/rankings/key', {
        json: { key: 'x' },
        auth: h.naledi,
      })
    ).status,
    403,
    "the ranking key is the owner's",
  );
  assert.equal(
    (
      await h.call('/api/v1/household/sharing', {
        json: { service: 'openrouter', enabled: 'yes' },
        auth: h.owner,
      })
    ).status,
    400,
  );
});

test("a read token reads the month's cost; a token for named bots does not; no token reaches the rest, however wide its scopes", async (t) => {
  const h = await household(t);
  const { bot } = await h.make('Alpha');
  const read = await h.token({ scopes: ['read'] });
  assert.deepEqual(
    [
      (await h.call('/api/v1/usage', { auth: read })).status,
      (await h.call('/api/v1/usage?month=2026-11', { auth: read })).body.data.month,
    ],
    [200, '2026-11'],
  );
  assert.equal(
    (await h.call('/api/v1/usage', { auth: await h.token({ scopes: ['read'], bots: [bot.id] }) }))
      .status,
    403,
    'the cost covers every bot',
  );
  assert.equal(
    (await h.call('/api/v1/usage', { auth: await h.token({ scopes: ['chat'] }) })).status,
    403,
    'a chat token does not read cost',
  );

  const wide = await h.token({ scopes: ['read', 'chat'] });
  const session: [string, object?][] = [
    ['/api/v1/providers/openrouter'],
    ['/api/v1/providers/custom'],
    ['/api/v1/providers/subscription'],
    ['/api/v1/budgets', { source: 'overall', monthlyUsd: 1 }],
    ['/api/v1/fixed-costs', { name: 'x', monthlyUsd: 1 }],
    ['/api/v1/fixed-costs/f/remove', {}],
    ['/api/v1/providers/openrouter/key', { key: 'x' }],
    ['/api/v1/providers/openrouter/key/remove', {}],
    ['/api/v1/providers/openrouter/models/enabled', { id: 'x', enabled: true }],
    ['/api/v1/providers/openrouter/refresh', {}],
    ['/api/v1/providers/openrouter/rankings/key', { key: 'x' }],
    ['/api/v1/providers/openrouter/rankings/key/remove', {}],
    ['/api/v1/providers/custom', { name: 'x', baseUrl: 'https://x.test', key: 'k' }],
    ['/api/v1/providers/custom/test', { name: 'x', baseUrl: 'https://x.test', key: 'k' }],
    ['/api/v1/providers/custom/p/refresh', {}],
    ['/api/v1/providers/custom/p/filter', { filter: '' }],
    ['/api/v1/providers/custom/p/models/enabled', { model: 'm', enabled: true }],
    ['/api/v1/providers/custom/p/models', { model: 'm' }],
    ['/api/v1/providers/custom/p/remove', {}],
    ['/api/v1/providers/subscription/flows', {}],
    ['/api/v1/providers/subscription/flows/f/respond', { promptId: 'p', value: 'x' }],
    ['/api/v1/providers/subscription/flows/f/cancel', {}],
    ['/api/v1/providers/subscription/sign-out', {}],
    ['/api/v1/providers/subscription/refresh', {}],
    ['/api/v1/model-settings/ranking', { value: 'curated', expectedRevision: 0 }],
    ['/api/v1/model-settings/ranking/undo', { id: 1, expectedRevision: 1 }],
    ['/api/v1/background-models/dream', { value: null, expectedRevision: 0 }],
    ['/api/v1/background-models/dream/undo', { id: 1, expectedRevision: 1 }],
    ['/api/v1/model-fallback', { models: [], expectedRevision: 0 }],
    ['/api/v1/model-fallback/undo', { id: 1, expectedRevision: 1 }],
    ['/api/v1/model-fallback/same-model', { sameModel: true, expectedRevision: 0 }],
    ['/api/v1/household/sharing', { service: 'openrouter', enabled: false }],
  ];
  for (const [path, json] of session)
    assert.equal((await h.call(path, { ...(json ? { json } : {}), auth: wide })).status, 403, path);
  assert.equal(
    (await h.call('/api/v1/usage', { auth: h.owner })).body.data.overall.capMicros,
    null,
    'nothing changed',
  );
});
