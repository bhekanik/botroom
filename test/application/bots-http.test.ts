import test from 'node:test';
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

const origin = 'http://localhost:4330';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const face = { v: 1, body: 'star', color: 'teal', eyes: 'round', eyeScale: 1 };

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-bots-http-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  const accessPath = join(dir, 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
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
  const token = async (input: object) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string, auth: Record<string, string> = owner) =>
    (await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth })).body
      .data;
  return { call, owner, naledi, token, make, people: () => access.people() };
}

test('a session lists, reads, makes, renames, dresses and deletes its own bot; another account sees a bot only once it is shared and never changes it', async (t) => {
  const h = await household(t);
  const made = await h.call('/api/v1/bots', {
    json: { name: 'Larder', instructions: 'Plans meals.', face },
    auth: h.owner,
  });
  assert.equal(made.status, 201);
  const bot = made.body.data;
  assert.deepEqual(
    [bot.owned, bot.faceCustom, bot.face.body, bot.instructions],
    [true, true, 'star', 'Plans meals.'],
  );
  assert.ok(
    (await h.call('/api/v1/bots', { auth: h.owner })).body.data.bots.some(
      (listed: { id: string }) => listed.id === bot.id && !('instructions' in listed),
    ),
  );
  assert.equal(
    (await h.call('/api/v1/bots', { json: { name: 'Larder' }, auth: h.owner })).status,
    400,
    'a name that is taken',
  );
  assert.equal(
    (await h.call('/api/v1/bots', { json: { name: 'Pantry', botId: 'x' }, auth: h.owner })).status,
    400,
    'a field the contract does not name',
  );
  assert.equal((await h.call('/api/v1/bots', { json: { name: 'Pantry' } })).status, 401);

  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}`, { auth: h.naledi })).status,
    404,
    'a private bot looks like no bot',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/rename`, {
        json: { name: 'Mine' },
        auth: h.naledi,
      })
    ).status,
    404,
  );
  const naledi = h.people().find((person) => person.name === 'Naledi')!.key;
  const operationId = randomUUID();
  const share = await h.call(`/api/v1/bots/${bot.id}/share`, {
    json: { person: naledi, shared: true, operationId },
    auth: h.owner,
  });
  assert.deepEqual(share.body.data, {
    subject: 'bot',
    id: bot.id,
    person: naledi,
    shared: true,
    changed: true,
  });
  assert.deepEqual(
    (
      await h.call(`/api/v1/bots/${bot.id}/share`, {
        json: { person: naledi, shared: true, operationId },
        auth: h.owner,
      })
    ).body.data,
    share.body.data,
    'the same operation answers the same',
  );
  const seen = (await h.call(`/api/v1/bots/${bot.id}`, { auth: h.naledi })).body.data;
  assert.deepEqual(
    [seen.owned, seen.instructions, seen.formerNames],
    [false, null, []],
    'the share list shows the bot, not its job',
  );
  for (const [path, json] of [
    ['rename', { name: 'Mine' }],
    ['face', { face: null }],
    ['delete', { confirmName: 'Larder' }],
    ['conversation/clear', { operationId: randomUUID() }],
    ['share', { person: 'owner', shared: false, operationId: randomUUID() }],
    ['mentions/apply', { formerName: 'x', items: [] }],
    ['names/release', { name: 'x' }],
  ]) {
    assert.equal(
      (await h.call(`/api/v1/bots/${bot.id}/${path}`, { json, auth: h.naledi })).status,
      403,
      `${path} is the owner's`,
    );
  }
  assert.equal((await h.call(`/api/v1/bots/${bot.id}/export`, { auth: h.naledi })).status, 403);
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}`, { auth: h.owner })).body.data.name,
    'Larder',
  );

  const renamed = await h.call(`/api/v1/bots/${bot.id}/rename`, {
    json: { name: 'Galley' },
    auth: h.owner,
  });
  assert.deepEqual(
    [
      renamed.status,
      renamed.body.data.changed,
      renamed.body.data.formerName,
      renamed.body.data.bot.name,
    ],
    [200, true, 'Larder', 'Galley'],
  );
  for (const [path, json] of [
    [`/api/v1/bots/${bot.id}/names/release`, { name: 'Larder' }],
    [`/api/v1/bots/${bot.id}/mentions/apply`, { formerName: 'Larder', items: [] }],
    [
      '/api/v1/preferences/undo',
      {
        botId: bot.id,
        id: renamed.body.data.auditId,
        expectedRevision: renamed.body.data.revision,
      },
    ],
  ] satisfies [string, object][]) {
    assert.equal((await h.call(path, { json, auth: h.naledi })).status, 403);
  }
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}`, { auth: h.owner })).body.data.name,
    'Galley',
  );
  const theirs = await h.make('Their Helper', h.naledi);
  assert.equal(
    (
      await h.call(`/api/v1/bots/${theirs.id}/rename`, {
        json: { name: 'Their Planner' },
        auth: h.naledi,
      })
    ).status,
    200,
  );
  assert.equal(
    (await h.call(`/api/v1/bots/${theirs.id}`, { auth: h.naledi })).body.data.name,
    'Their Planner',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${theirs.id}/rename`, {
        json: { name: 'Owner Takes It' },
        auth: h.owner,
      })
    ).status,
    404,
    'nor can the workspace owner touch it',
  );
  assert.equal(
    (await h.call('/api/v1/bots/Galley/rename', { json: { name: 'Other' }, auth: h.owner })).status,
    404,
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/rename`, {
        json: { name: 'X', extra: 1 },
        auth: h.owner,
      })
    ).status,
    400,
  );
  const reset = await h.call(`/api/v1/bots/${bot.id}/face`, {
    json: { face: null },
    auth: h.owner,
  });
  assert.equal(reset.body.data.faceCustom, false, 'null puts the seeded face back');
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/face`, {
        json: { face: { ...face, body: 'nope' } },
        auth: h.owner,
      })
    ).status,
    400,
  );
  assert.equal(
    (await h.call('/api/v1/bots/nope/face', { json: { face }, auth: h.owner })).status,
    404,
  );
  const copy = await h.call(`/api/v1/bots/${bot.id}/export`, { auth: h.owner });
  assert.match(copy.body, /Galley/);

  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/delete`, {
        json: { confirmName: 'Larder' },
        auth: h.owner,
      })
    ).status,
    400,
    'the old name is not the name',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/delete`, {
        json: { confirmName: 'Galley' },
        auth: h.owner,
      })
    ).status,
    200,
  );
  assert.equal((await h.call(`/api/v1/bots/${bot.id}`, { auth: h.owner })).status, 404);
});

test('tokens read only permitted bots and never administer or copy them', async (t) => {
  const h = await household(t);
  const bot = await h.make('Alpha');
  const other = await h.make('Beta');
  const privateBot = await h.make('Private', h.naledi);
  const wide = await h.token({ scopes: ['read', 'chat'] });
  const listed = await h.call('/api/v1/bots', { auth: wide });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.deepEqual(
    listed.body.data.bots.map((row: { id: string }) => row.id).sort(),
    [bot.id, other.id].sort(),
  );
  const narrow = await h.token({ scopes: ['read'], bots: [bot.id] });
  const narrowed = await h.call('/api/v1/bots', { auth: narrow });
  assert.equal(narrowed.status, 200, JSON.stringify(narrowed.body));
  assert.deepEqual(
    narrowed.body.data.bots.map((row: { id: string }) => row.id),
    [bot.id],
  );
  const permitted = await h.call(`/api/v1/bots/${bot.id}`, { auth: narrow });
  assert.equal(permitted.status, 200, JSON.stringify(permitted.body));
  assert.equal(permitted.body.data.id, bot.id);
  assert.equal((await h.call(`/api/v1/bots/${other.id}`, { auth: narrow })).status, 404);
  for (const auth of [wide, narrow])
    assert.equal((await h.call(`/api/v1/bots/${privateBot.id}`, { auth })).status, 404);
  const session: [string, string, unknown?][] = [
    ['POST', '/api/v1/bots', { name: 'Made' }],
    ['POST', '/api/v1/bots/suggest', { name: 'Travel Planner' }],
    ['POST', `/api/v1/bots/${bot.id}/rename`, { name: 'Other' }],
    ['POST', `/api/v1/bots/${bot.id}/names/release`, { name: 'x' }],
    ['GET', `/api/v1/bots/${bot.id}/mentions?name=x`],
    ['POST', `/api/v1/bots/${bot.id}/mentions/apply`, { formerName: 'x', items: [] }],
    ['POST', `/api/v1/bots/${bot.id}/face`, { face: null }],
    ['POST', `/api/v1/bots/${bot.id}/delete`, { confirmName: 'Alpha' }],
    ['POST', `/api/v1/bots/${bot.id}/conversation/clear`, { operationId: randomUUID() }],
    ['GET', `/api/v1/bots/${bot.id}/export`],
    [
      'POST',
      `/api/v1/bots/${bot.id}/share`,
      { person: 'owner', shared: true, operationId: randomUUID() },
    ],
  ];
  for (const [method, path, json] of session)
    assert.equal(
      (await h.call(path, { method, json, auth: wide })).status,
      403,
      `${method} ${path}`,
    );
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}`, { auth: h.owner })).body.data.name,
    'Alpha',
    'nothing changed',
  );
  const suggested = await h.call('/api/v1/bots/suggest', {
    json: { name: 'Wedding Planner' },
    auth: h.owner,
  });
  assert.equal(suggested.status, 200, JSON.stringify(suggested.body));
  assert.equal(suggested.body.data.kind, 'domain');
  assert.equal(suggested.body.data.source, 'domain');
  assert.match(suggested.body.data.roleSummary, /event/i);
});
