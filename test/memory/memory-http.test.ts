import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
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

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string };
type Household = Awaited<ReturnType<typeof household>>;

const origin = 'http://localhost:4330';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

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
  const call = async (path: string, { json, auth = {}, method }: Call = {}) => {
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
  const token = async (input: Record<string, unknown>) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string, auth: Headers = owner) =>
    (await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth })).body
      .data;
  return { call, owner, naledi, token, make, runtime, url };
}

const desk = async (h: Household, bot: { id: string }, auth: Headers = h.owner) =>
  (await h.call('/api/v1/desks', { json: { botId: bot.id }, auth })).body.data.chatId;

test('a session saves and finds a bot’s notes; another account reaches none of its notes or memory', async (t) => {
  const h = await household(t);
  const bot = await h.make('Larder'),
    chatId = await desk(h, bot);
  const note = await h.call(`/api/v1/chats/${chatId}/knowledge/notes`, {
    json: { note: { title: 'Bins', body: 'Bins go out on Tuesday.' } },
    auth: h.owner,
  });
  assert.equal(note.status, 200, JSON.stringify(note.body));
  assert.deepEqual(
    (
      await h.call(`/api/v1/chats/${chatId}/knowledge?q=bins`, { auth: h.owner })
    ).body.data.notes.map((n: { id: string }) => n.id),
    [note.body.data.id],
  );
  for (const [method, path, json] of [
    ['GET', `/api/v1/chats/${chatId}/knowledge`],
    ['POST', `/api/v1/chats/${chatId}/knowledge/notes`, { note: { title: 'x', body: 'y' } }],
    ['POST', `/api/v1/bots/${bot.id}/memory`, { key: 'k', value: 'v' }],
  ] satisfies [string, string, unknown?][]) {
    assert.equal(
      (await h.call(path, { method, json, auth: h.naledi })).status,
      404,
      `${method} ${path}`,
    );
  }
});

test('a read token reads what it names; a token narrowed to a bot gets 404 for another bot’s notes and skills, and cannot read the account’s About you', async (t) => {
  const h = await household(t);
  const [alpha, beta] = [await h.make('Alpha'), await h.make('Beta')];
  const [alphaChat, betaChat] = [await desk(h, alpha), await desk(h, beta)];
  await h.call(`/api/v1/chats/${alphaChat}/knowledge/notes`, {
    json: { note: { title: 'Bins', body: 'Tuesday.' } },
    auth: h.owner,
  });
  await h.call('/api/v1/about-you/entries', { json: { text: 'Vegetarian' }, auth: h.owner });
  const all = await h.token({ scopes: ['read'] });
  assert.equal(
    (await h.call(`/api/v1/chats/${alphaChat}/knowledge?q=bins`, { auth: all })).body.data.notes
      .length,
    1,
  );
  assert.equal((await h.call('/api/v1/about-you', { auth: all })).body.data.entries.length, 1);
  assert.equal((await h.call('/api/v1/skills', { auth: all })).status, 200);

  const narrowed = await h.token({ scopes: ['read'], bots: [alpha.id] });
  assert.equal(
    (await h.call(`/api/v1/chats/${alphaChat}/knowledge?q=bins`, { auth: narrowed })).status,
    200,
  );
  assert.equal((await h.call(`/api/v1/skills?bot=${alpha.id}`, { auth: narrowed })).status, 200);
  for (const path of [`/api/v1/chats/${betaChat}/knowledge`, `/api/v1/skills?bot=${beta.id}`]) {
    const other = await h.call(path, { auth: narrowed });
    assert.equal(other.status, 404, path);
  }
  for (const path of ['/api/v1/about-you', '/api/v1/skills', '/api/v1/skills/mine'])
    assert.equal(
      (await h.call(path, { auth: narrowed })).status,
      403,
      `${path} belongs to the whole account`,
    );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${alphaChat}/knowledge`, {
        auth: await h.token({ scopes: ['chat'] }),
      })
    ).status,
    403,
    'a chat token does not read notes',
  );
});

test('no token reaches an operation that writes, copies or decides, however wide its scopes', async (t) => {
  const h = await household(t);
  const bot = await h.make('Alpha'),
    chatId = await desk(h, bot);
  const wide = await h.token({ scopes: ['read', 'chat'] });
  const chat = `/api/v1/chats/${chatId}`;
  const session: [string, string, unknown?][] = [
    ['POST', '/api/v1/about-you/entries', { text: 'x' }],
    ['POST', '/api/v1/about-you/entries/e/update', { expectedRevision: 1 }],
    ['POST', '/api/v1/about-you/entries/e/remove', { expectedRevision: 1 }],
    ['POST', '/api/v1/about-you/entries/e/restore', { expectedRevision: 1 }],
    ['POST', '/api/v1/about-you/entries/e/forget', { expectedRevision: 1 }],
    ['POST', '/api/v1/about-you/setting', { enabled: false }],
    ['GET', '/api/v1/about-you/export'],
    ['POST', `${chat}/knowledge/notes`, { note: { title: 'x', body: 'y' } }],
    ['POST', `${chat}/knowledge/notes/n/forget`, { expectedRevision: 1 }],
    ['POST', `${chat}/knowledge/notes/n/share`, { expectedRevision: 1, requestId: 'r' }],
    ['POST', `${chat}/knowledge/restore`, { bundle: {} }],
    ['POST', `${chat}/knowledge/rebuild`, {}],
    ['GET', `${chat}/knowledge/export`],
    [
      'POST',
      '/api/v1/skills/change',
      { botId: null, id: 'x', expectedRevision: 0, expectedGlobalRevision: 0 },
    ],
    ['POST', '/api/v1/skills/mine', { actionId: 'a', name: 'n', description: 'd', body: 'b' }],
    ['POST', '/api/v1/skills/mine/s/update', { expectedRevision: 1, actionId: 'a', body: 'b' }],
    [
      'POST',
      '/api/v1/skills/mine/s/state',
      { expectedRevision: 1, actionId: 'a', action: 'archive' },
    ],
    ['POST', '/api/v1/skills/mine/s/scope', { expectedRevision: 1, actionId: 'a', all: true }],
    ['POST', '/api/v1/skills/mine/parse', { files: [] }],
    ['POST', '/api/v1/skills/mine/import', {}],
    ['POST', '/api/v1/skill-drafts/d/approve', { chatId }],
    ['POST', '/api/v1/skill-drafts/d/reject', { chatId }],
    ['POST', '/api/v1/constraint-proposals/c/decision', { chatId, keep: true }],
  ];
  for (const [method, path, json] of session)
    assert.equal(
      (await h.call(path, { method, json, auth: wide })).status,
      403,
      `${method} ${path}`,
    );
  assert.deepEqual(
    (await h.call('/api/v1/about-you', { auth: h.owner })).body.data.entries,
    [],
    'nothing changed',
  );
});

test('sharing a note is the owner’s decision on a card in their own chat; another account sees neither the card nor the note', async (t) => {
  const h = await household(t);
  const [alpha, beta] = [await h.make('Alpha'), await h.make('Beta')];
  const [alphaChat, betaChat] = [await desk(h, alpha), await desk(h, beta)];
  const note = (
    await h.call(`/api/v1/chats/${alphaChat}/knowledge/notes`, {
      json: { note: { title: 'Bins', body: 'Tuesday.' } },
      auth: h.owner,
    })
  ).body.data;
  const card = (
    await h.call(`/api/v1/chats/${alphaChat}/knowledge/notes/${note.id}/share`, {
      json: { expectedRevision: note.revision, requestId: 'share-1' },
      auth: h.owner,
    })
  ).body.data;
  assert.equal(
    (
      await h.call(`/api/v1/policy-cards/${card.id}/decision`, {
        json: { fingerprint: card.fingerprint, decision: 'allow' },
        auth: h.naledi,
      })
    ).status,
    404,
    'a card in someone else’s chat',
  );
  assert.equal(
    (
      await h.call(`/api/v1/policy-cards/${card.id}/decision`, {
        json: { fingerprint: card.fingerprint, decision: 'allow' },
        auth: h.owner,
      })
    ).status,
    200,
  );
  const shared = (await h.call(`/api/v1/chats/${betaChat}/knowledge?q=bins`, { auth: h.owner }))
    .body.data.notes[0];
  assert.deepEqual(
    [shared.scope, shared.body],
    ['shared', 'Tuesday.'],
    'the owner’s other bot now reads it',
  );
  assert.equal(
    (await h.call(`/api/v1/chats/${betaChat}/knowledge?q=bins`, { auth: h.naledi })).status,
    404,
    'and another account still does not',
  );
});

test('the person keeps or drops a rule the overnight review proposed from its card; the Needs you item clears', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler');
  const chatId = await desk(h, bot);
  const task = await h.runtime.createChat(bot.id, 'Newer task');
  h.runtime.store.setThread(task.id, bot.id, 'task', 'account:owner');
  const helper = await h.runtime.createChat(bot.id, 'Newer helper');
  h.runtime.store.setThread(helper.id, bot.id, 'helper', 'account:owner');
  const propose = (text: string, effect: string) =>
    h.runtime.constraints.addFromDream(bot.id, 'owner', { text, kind: 'do_not' }, effect)
      .constraint;
  const kept = propose('Do not book anything before 9am.', 'job-1:constraint:0');
  const dropped = propose('Do not read the shared inbox.', 'job-1:constraint:1');
  const workspace = async () =>
    (await h.call(`/api/v1/workspace?chat=${chatId}&transcript=none`, { auth: h.owner })).body.data;
  const cards = async () => (await workspace()).constraintProposals;
  const ledger = async () =>
    (await workspace()).userRequests.requests
      .filter((row: { kind: string }) => row.kind === 'constraint')
      .map((row: Record<string, unknown>) => [row.id, row.status, row.answerable])
      .sort();
  assert.deepEqual(
    (await cards()).map((card: Record<string, unknown>) => [
      card.text,
      card.status,
      card.decided,
      card.message,
    ]),
    [
      ['Do not book anything before 9am.', 'pending', null, null],
      ['Do not read the shared inbox.', 'pending', null, null],
    ],
    'both proposals show as cards; neither source message can be found',
  );
  assert.deepEqual(
    await ledger(),
    [
      [`constraint-${dropped.id}`, 'pending', true],
      [`constraint-${kept.id}`, 'pending', true],
    ].sort(),
    'the request ledger lists both',
  );
  const open = () =>
    h.runtime.attention
      .pending()
      .filter((item) => item.target.startsWith('constraint-'))
      .map((item) => [item.target, item.chatId]);
  assert.deepEqual(open(), [
    [`constraint-${kept.id}`, chatId],
    [`constraint-${dropped.id}`, chatId],
  ]);

  const decide = (id: string, keep: boolean, auth = h.owner, target = chatId) =>
    h.call(`/api/v1/constraint-proposals/${id}/decision`, { json: { chatId: target, keep }, auth });
  const requests = async (id: string) => {
    const result = await h.call(`/api/v1/chats/${id}/requests`, { auth: h.owner });
    assert.equal(result.status, 200);
    return result.body.data.requests.filter((row: { kind: string }) => row.kind === 'constraint');
  };
  assert.equal(h.runtime.dream.homeChat(bot.id)?.id, chatId);
  assert.equal(h.runtime.dreamAll.chatFor(bot.id, 'owner')?.id, chatId);
  assert.equal((await h.runtime.chatSnapshot(chatId)).constraintProposals.length, 2);
  assert.equal((await requests(chatId)).length, 2);
  for (const id of [task.id, helper.id]) {
    assert.deepEqual((await h.runtime.chatSnapshot(id)).constraintProposals, []);
    assert.deepEqual(await requests(id), []);
    assert.equal((await decide(kept.id, true, h.owner, id)).status, 400);
  }
  const setExcluded = (action: 'exclude' | 'include') =>
    h.runtime.conversationLife.change({
      chatId,
      expectedRevision: h.runtime.conversationLife.metadata(chatId).revision,
      action,
      actionId: randomUUID(),
    });
  setExcluded('exclude');
  assert.deepEqual(open(), []);
  assert.deepEqual(await cards(), []);
  assert.deepEqual(await requests(chatId), []);
  assert.equal((await decide(kept.id, true)).status, 400);
  setExcluded('include');
  assert.equal((await cards()).length, 2);
  assert.equal((await decide(kept.id, true, h.naledi)).status, 404, 'another account');
  assert.deepEqual((await decide(kept.id, true)).body.data, {
    id: kept.id,
    status: 'active',
    kept: true,
  });
  assert.deepEqual(open(), [[`constraint-${dropped.id}`, chatId]]);
  assert.deepEqual(
    (await requests(chatId))
      .filter((row: { answerable: boolean }) => row.answerable)
      .map((row: { id: string }) => row.id),
    [`constraint-${dropped.id}`],
  );
  assert.deepEqual((await decide(dropped.id, false)).body.data, {
    id: dropped.id,
    status: 'rejected',
    kept: false,
  });
  const again = await decide(kept.id, false);
  assert.equal(again.status, 400, 'a settled rule is not decided twice');
  assert.match(JSON.stringify(again.body), /not waiting for a decision/);

  assert.deepEqual(open(), [], 'the Needs you items are gone');
  assert.deepEqual(
    h.runtime.constraints.forChat(chatId, 'owner').map((rule) => rule.text),
    ['Do not book anything before 9am.'],
  );
  assert.deepEqual(
    (await cards()).map((card: Record<string, unknown>) => [card.status, typeof card.decided]),
    [
      ['active', 'number'],
      ['rejected', 'number'],
    ],
    'the cards stay as records of the decision',
  );
  assert.deepEqual(
    await ledger(),
    [
      [`constraint-${dropped.id}`, 'rejected', false],
      [`constraint-${kept.id}`, 'approved', false],
    ].sort(),
  );
});
