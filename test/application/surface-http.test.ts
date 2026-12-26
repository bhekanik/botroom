import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  parsePageList,
  parsePageOne,
  parsePageSettings,
} from '../../contracts/generated/client.generated.mjs';
import { createInvalidationFeed } from '../../server/application/events.ts';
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
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { Runtime } from '../../server/runtime/compose.ts';
import { WORKSPACE_ACCOUNT_FIELDS } from '../../contracts/index.ts';
import type { InvalidationValue } from '../../contracts/index.ts';
import type { PiEntry } from '../../server/conversation/index.ts';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string };
type GroupCreate = Parameters<Runtime['groupRunner']['create']>[0];

const origin = 'http://localhost:4333';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-surface-http-'));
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
  const token = async (input?: { scopes?: string[]; bots?: string[] | null }) => {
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
  const context = async (auth: Headers) =>
    (await call('/api/v1/workspace', { auth })).body.data.attention.context;
  return { call, owner, naledi, token, make, context, runtime, url };
}

test('workspace.read gives a session its snapshot, and a chat it may not see answers as one that does not exist', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Alpha');
  const whole = await h.call('/api/v1/workspace', { auth: h.owner });
  assert.equal(whole.status, 200);
  assert.deepEqual(
    [
      whole.body.data.bots.map((b: { name: string }) => b.name),
      whole.body.data.viewer.owner,
      typeof whole.body.data.attention.context,
    ],
    [['Alpha'], true, 'string'],
  );
  const chat = await h.call(`/api/v1/workspace?chat=${chatId}`, { auth: h.owner });
  assert.deepEqual(
    [
      chat.status,
      chat.body.data.chats.some(
        (c: { id: string; botId: string }) => c.id === chatId && c.botId === bot.id,
      ),
      chat.body.data.view !== null,
    ],
    [200, true, true],
  );
  assert.equal(
    (await h.call(`/api/v1/workspace?chat=${chatId}&transcript=none`, { auth: h.owner })).body.data
      .view,
    null,
    'the tail can be left out',
  );

  const hidden = await h.call(`/api/v1/workspace?chat=${chatId}`, { auth: h.naledi });
  const missing = await h.call('/api/v1/workspace?chat=nope', { auth: h.naledi });
  assert.deepEqual([hidden.status, hidden.body.error.message], [404, 'Chat not found.']);
  assert.deepEqual(
    [missing.status, missing.body.error.message],
    [hidden.status, hidden.body.error.message],
    'a probe cannot tell the two apart',
  );
  const prefetch = (chat: string) =>
    h.call(`/api/v1/workspace?chat=${chat}`, { auth: { ...h.naledi, 'botroom-prefetch': '1' } });
  assert.deepEqual(
    [(await prefetch(chatId)).status, (await prefetch('nope')).status],
    [204, 204],
    'a warm read of a gone chat answers quietly, the same for hidden and missing',
  );
  assert.equal((await h.call('/api/v1/workspace?chat=x&extra=1', { auth: h.owner })).status, 400);
  assert.equal((await h.call('/api/v1/workspace?transcript=all', { auth: h.owner })).status, 400);
  assert.equal((await h.call('/api/v1/workspace')).status, 401);
  const packed = await fetch(`${h.url}/api/v1/workspace`, {
    headers: { ...h.owner, 'accept-encoding': 'gzip' },
  });
  assert.deepEqual(
    [
      packed.headers.get('content-encoding'),
      packed.headers.get('vary'),
      (await packed.json()).data.viewer.owner,
    ],
    ['gzip', 'Accept-Encoding', true],
    'a large snapshot is compressed for a client that accepts it',
  );
  const smaller = await fetch(`${h.url}/api/v1/workspace`, {
    headers: { ...h.owner, 'accept-encoding': 'gzip, br' },
  });
  assert.deepEqual(
    [smaller.headers.get('content-encoding'), (await smaller.json()).data.viewer.owner],
    ['br', true],
    'a client that accepts brotli gets brotli',
  );
});

test('a chat-scope read plus the account part of another read equals the full chat read, for each account', async (t) => {
  const h = await household(t);
  const alpha = await h.make('Alpha');
  const beta = await h.make('Beta');
  const gamma = (
    await h.call('/api/v1/bots', {
      json: { name: 'Gamma', instructions: 'Gamma helps.' },
      auth: h.naledi,
    })
  ).body.data;
  const gammaDesk = (await h.call('/api/v1/desks', { json: { botId: gamma.id }, auth: h.naledi }))
    .body.data.chatId;
  const read = async (auth: Headers, query: string) => {
    const response = await h.call(`/api/v1/workspace${query}`, { auth });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };
  const cases: [Headers, string, string][] = [
    [h.owner, alpha.chatId, `?chat=${beta.chatId}`],
    [h.naledi, gammaDesk, ''],
  ];
  for (const [auth, chatId, other] of cases) {
    const full = await read(auth, `?chat=${chatId}`);
    const part = await read(auth, `?chat=${chatId}&scope=chat`);
    const base = await read(auth, other);
    assert.ok(
      WORKSPACE_ACCOUNT_FIELDS.every((field) => !(field in part)),
      'no account field is sent',
    );
    const merged: Record<string, unknown> = { ...part };
    for (const field of WORKSPACE_ACCOUNT_FIELDS) if (field in base) merged[field] = base[field];
    merged.attention = {
      ...base.attention,
      received: part.attention.received,
      unread: part.attention.unread,
    };
    const { activityCursor: cursor, ...rest } = merged;
    const { activityCursor: fullCursor, ...expected } = full;
    assert.ok(BigInt(String(cursor)) >= BigInt(String(fullCursor)), 'the cursor only moves on');
    assert.deepEqual(rest, expected);
  }
  const prefetch = { ...h.naledi, 'botroom-prefetch': '1' };
  assert.deepEqual(
    [
      (await h.call(`/api/v1/workspace?chat=${alpha.chatId}&scope=chat`, { auth: h.naledi }))
        .status,
      (await h.call(`/api/v1/workspace?chat=${alpha.chatId}&scope=chat`, { auth: prefetch }))
        .status,
      (await h.call('/api/v1/workspace?scope=chat', { auth: h.owner })).status,
    ],
    [404, 204, 400],
    'a hidden chat stays hidden, and a scope needs a chat',
  );
});

test('only the current private owner session can mark a visible question unneeded', async (t) => {
  const h = await household(t);
  const { chatId } = await h.make('Question feedback');
  const run = h.runtime.store.beginRun(chatId, 'question-feedback')!;
  const card = h.runtime.interactions.request(
    { questions: [{ question: 'Which date?', options: [] }], kind: 'consent', tried: [] },
    chatId,
    'question',
    run,
  );
  const path = `/api/v1/chats/${chatId}/question-feedback`;
  const json = { requestId: `intent-${card.id}` };
  const token = await h.token();
  assert.equal((await h.call(path, { json, auth: token })).status, 403);
  assert.equal((await h.call(path, { json, auth: h.naledi })).status, 404);
  assert.equal((await h.call(path, { json })).status, 401);
  assert.equal(
    (await h.call(path, { json: { ...json, unneeded: false }, auth: h.owner })).status,
    400,
  );
  const missing = await h.call(path, { json: { requestId: 'intent-missing' }, auth: h.owner });
  assert.deepEqual(
    [missing.status, missing.body.error.code, missing.body.error.message],
    [404, 'not_found', 'Question not found.'],
  );
  for (let i = 0; i < 2; i++) {
    const marked = await h.call(path, { json, auth: h.owner });
    assert.deepEqual([marked.status, marked.body.data], [200, { ...json, unneeded: true }]);
  }
  const ledger = await h.call(`/api/v1/chats/${chatId}/requests`, { auth: h.owner });
  assert.deepEqual(
    [ledger.body.data.requests[0].unneeded, ledger.body.data.requests[0].questionMetadata],
    [true, { kind: 'consent', tried: [] }],
  );
  assert.equal(
    h.runtime.interactions.question(card.id)!.status,
    'pending',
    'a consent label grants no permission',
  );
  assert.equal(
    h.runtime.store.db.prepare('SELECT count(*) AS n FROM question_feedback').get()!.n,
    1,
  );
  const trust = await h.call('/api/v1/trust', { auth: h.owner });
  const { asked, unneeded, rate } = trust.body.data.metrics.unneededQuestions;
  assert.deepEqual([asked, unneeded, rate], [1, 1, 1]);
});

test('a group is made, posted in and left through operations, and only its members reach it', async (t) => {
  const h = await household(t);
  const { bot } = await h.make('Alpha');
  const naledi = (await h.call('/api/v1/workspace', { auth: h.owner })).body.data.people.find(
    (person: { name: string }) => person.name === 'Naledi',
  ).key;
  const made = await h.call('/api/v1/groups', {
    json: {
      name: 'Trip',
      people: [naledi],
      botIds: [bot.id],
      persistent: false,
      operationId: randomUUID(),
    },
    auth: h.owner,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.data.id;
  const posted = await h.call(`/api/v1/groups/${id}/messages`, {
    json: { content: 'Hello everyone', addressed: [], operationId: randomUUID() },
    auth: h.naledi,
  });
  assert.equal(posted.status, 202, JSON.stringify(posted.body));
  const transcript = await h.call(`/api/v1/groups/${id}/transcript`, { auth: h.owner });
  assert.ok(
    transcript.body.data.items.some((item: { body: string }) => item.body === 'Hello everyone'),
  );
  assert.equal(
    (
      await h.call(`/api/v1/groups/${id}/leave`, {
        json: { operationId: randomUUID() },
        auth: h.naledi,
      })
    ).status,
    200,
  );
  assert.equal(
    (await h.call(`/api/v1/groups/${id}/transcript`, { auth: h.naledi })).status,
    404,
    'someone who left is out',
  );
  const outsider = await h.token({ scopes: ['read', 'chat'] });
  for (const [path, json] of [
    [
      '/api/v1/groups',
      { name: 'x', people: [], botIds: [], persistent: false, operationId: randomUUID() },
    ],
    [`/api/v1/groups/${id}/messages`, { content: 'hi', operationId: randomUUID() }],
  ] satisfies [string, unknown][])
    assert.equal((await h.call(path, { json, auth: outsider })).status, 403, path);
  assert.equal((await h.call(`/api/v1/groups/${id}/transcript`, { auth: outsider })).status, 403);
});

test('the Library lists for a read token that names the bot; saving, removing and deleting are for a session, and a stale tab answers 409', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Alpha');
  const other = await h.make('Beta');
  const read = await h.token({ scopes: ['read'], bots: [bot.id] });
  const list = await h.call(`/api/v1/bots/${bot.id}/library`, { auth: h.owner });
  assert.deepEqual([list.status, list.body.data.artifacts], [200, []]);
  assert.equal((await h.call(`/api/v1/bots/${bot.id}/library`, { auth: read })).status, 200);
  assert.equal(
    (await h.call(`/api/v1/bots/${other.bot.id}/library`, { auth: read })).status,
    404,
    'a token for one bot does not read another',
  );
  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}/library`, { auth: h.naledi })).status,
    404,
    'a bot that is not theirs',
  );
  assert.equal((await h.call(`/api/v1/bots/${bot.id}/library?x=1`, { auth: h.owner })).status, 400);

  const save = await h.call(`/api/v1/chats/${chatId}/library`, {
    json: { entryId: 1, text: 'A note', operationId: randomUUID() },
    auth: h.owner,
  });
  assert.deepEqual(
    [save.status, typeof save.body.error.message],
    [400, 'string'],
    'a message that is not in the chat',
  );
  assert.equal(
    (
      await h.call(`/api/v1/chats/${chatId}/library`, {
        json: {
          entryId: 1,
          text: 'A note',
          image: { url: 'u', signature: 's' },
          operationId: randomUUID(),
        },
        auth: h.owner,
      })
    ).status,
    400,
    'text or a picture, not both',
  );
  const context = await h.context(h.owner);
  assert.equal(
    (
      await h.call('/api/v1/library/x/remove', {
        json: { context: 'another-session' },
        auth: h.owner,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await h.call('/api/v1/library/x/delete-request', {
        json: { context: 'another-session' },
        auth: h.owner,
      })
    ).status,
    409,
  );
  assert.deepEqual(
    (await h.call('/api/v1/library/x/delete-request', { json: { context }, auth: h.owner })).body
      .data,
    { deleted: 0, failed: 0 },
  );
  const wide = await h.token({ scopes: ['read', 'chat'] });
  for (const [path, json] of [
    [`/api/v1/chats/${chatId}/library`, { entryId: 1, text: 'x', operationId: randomUUID() }],
    ['/api/v1/library/x/remove', { context }],
    ['/api/v1/library/x/delete-request', { context }],
  ] satisfies [string, unknown][]) {
    assert.equal((await h.call(path, { json, auth: wide })).status, 403, path);
  }
});

test('pages are listed, kept, widened and taken down by a session that carries its context; no token reaches them', async (t) => {
  const h = await household(t);
  const { bot, chatId } = await h.make('Alpha');
  const context = await h.context(h.owner);
  const list = await h.call(`/api/v1/pages?bot=${bot.id}`, { auth: h.owner });
  assert.deepEqual(
    [list.status, list.body.data.pages, typeof list.body.data.expiryDays],
    [200, [], 'number'],
  );
  assert.equal(parsePageList(list.body.data).networkAllowed, true);
  assert.equal(parsePageList(list.body.data).pagesHost, null);
  const published = await h.runtime.pages.publish({
    account: 'owner',
    botId: bot.id,
    chatId,
    title: 'Listener page',
    html: '<p>fixture</p>',
    marked: false,
  });
  const populated = await h.call(`/api/v1/pages?bot=${bot.id}`, { auth: h.owner });
  assert.deepEqual(parsePageList(populated.body.data).pages[0], { ...published, botName: 'Alpha' });
  const visibility = await h.call(`/api/v1/pages/${published.id}/visibility`, {
    json: { context, visibility: 'household' },
    auth: h.owner,
  });
  assert.equal(parsePageOne(visibility.body.data).page.visibility, 'household');
  const kept = await h.call(`/api/v1/pages/${published.id}/keep`, {
    json: { context, keep: true },
    auth: h.owner,
  });
  assert.deepEqual(
    [parsePageOne(kept.body.data).page.keep, parsePageOne(kept.body.data).page.expiresAt],
    [true, null],
  );
  const deleted = await h.call(`/api/v1/pages/${published.id}/delete`, {
    json: { context },
    auth: h.owner,
  });
  assert.deepEqual(
    [
      parsePageOne(deleted.body.data).page.title,
      parsePageOne(deleted.body.data).page.removedReason,
    ],
    ['', 'deleted'],
  );
  assert.equal((await h.call('/api/v1/pages?bot=nope', { auth: h.owner })).status, 404);
  assert.equal(
    (await h.call(`/api/v1/pages?bot=${bot.id}`, { auth: h.naledi })).status,
    404,
    'a bot that is not theirs',
  );
  assert.equal((await h.call('/api/v1/pages?other=1', { auth: h.owner })).status, 400);

  const settings = await h.call('/api/v1/page-settings', {
    json: { context, expiryDays: 90 },
    auth: h.owner,
  });
  assert.equal(parsePageSettings(settings.body.data).expiryDays, 90);
  assert.equal(
    parsePageSettings((await h.call('/api/v1/page-settings', { auth: h.owner })).body.data)
      .expiryDays,
    90,
  );
  assert.deepEqual(
    [
      settings.status,
      settings.body.data.expiryDays,
      (await h.call('/api/v1/page-settings', { auth: h.owner })).body.data.expiryDays,
    ],
    [200, 90, 90],
  );
  assert.equal(
    (
      await h.call('/api/v1/page-settings', {
        json: { context: 'another-session', expiryDays: 7 },
        auth: h.owner,
      })
    ).status,
    409,
    'a stale tab',
  );
  assert.equal(
    (await h.call('/api/v1/page-settings', { json: { context, expiryDays: -1 }, auth: h.owner }))
      .status,
    400,
  );
  for (const [path, json] of [
    ['/api/v1/pages/nope/keep', { context, keep: true }],
    ['/api/v1/pages/nope/visibility', { context, visibility: 'private' }],
    ['/api/v1/pages/nope/delete', { context }],
    [`/api/v1/chats/${chatId}/pages`, { context, callId: 'nope' }],
  ] satisfies [string, object][]) {
    assert.equal((await h.call(path, { json, auth: h.owner })).status, 404, path);
    assert.equal(
      (await h.call(path, { json: { ...json, context: 'another-session' }, auth: h.owner })).status,
      409,
      path,
    );
  }
  const wide = await h.token({ scopes: ['read', 'chat'] });
  for (const [path, json] of [
    ['/api/v1/pages'],
    ['/api/v1/page-settings'],
    ['/api/v1/page-settings', { context, expiryDays: 7 }],
    ['/api/v1/pages/x/keep', { context, keep: true }],
    [`/api/v1/chats/${chatId}/pages`, { context, callId: 'x' }],
  ] satisfies [string, unknown?][]) {
    assert.equal((await h.call(path, { ...(json ? { json } : {}), auth: wide })).status, 403, path);
  }
});

test('no token reaches the workspace or a retry, however wide its scopes', async (t) => {
  const h = await household(t);
  const { chatId, bot } = await h.make('Alpha');
  const wide = await h.token({ scopes: ['read', 'chat'] });
  for (const [path, json] of [
    ['/api/v1/workspace'],
    [`/api/v1/chats/${chatId}/retry`, { operationId: randomUUID() }],
  ] satisfies [string, unknown?][]) {
    assert.equal((await h.call(path, { ...(json ? { json } : {}), auth: wide })).status, 403, path);
  }
});

test('group Reply and reaction routes preserve the target and refuse tokens and departed members', async (t) => {
  const h = await household(t);
  const { bot } = await h.make('Group actions');
  const person = (await h.call('/api/v1/workspace', { auth: h.owner })).body.data.people.find(
    (value: { name: string }) => value.name === 'Naledi',
  ).key;
  const groupId = h.runtime.groupRunner.create(
    fake<GroupCreate>({
      account: 'owner',
      people: [person],
      botIds: [bot.id],
      persistent: true,
      actionId: randomUUID(),
    }),
  ).id;
  const source = h.runtime.groups.addMessage({
    groupId,
    author: 'owner',
    body: 'Use the morning.',
    addressed: [],
    requestId: randomUUID(),
  }).message;
  const target = { entryId: `m${source.id}`, messageIndex: 0 };
  const body = {
    operationId: randomUUID(),
    content: 'That works.',
    addressed: [],
    replyTo: target,
  };
  const path = `/api/v1/groups/${groupId}`;
  const sent = await h.call(`${path}/messages`, { json: body, auth: h.naledi });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  assert.deepEqual(
    (await h.call(`${path}/messages`, { json: body, auth: h.naledi })).body.data,
    sent.body.data,
  );
  const view = await h.call(`${path}/transcript?limit=100`, { auth: h.owner });
  const reply = view.body.data.items.find(
    (item: { id: string }) => item.id === `m${sent.body.data.id}`,
  );
  assert.deepEqual(reply.replyTo.target, target);
  assert.equal(reply.replyTo.text, 'Use the morning.');
  const selfReaction = await h.call(`${path}/reactions`, {
    json: { operationId: randomUUID(), target, emoji: '❤️', expectedRevision: 0 },
    auth: h.owner,
  });
  assert.equal(selfReaction.status, 400, JSON.stringify(selfReaction.body));
  const reaction = { operationId: randomUUID(), target, emoji: '❤️', expectedRevision: 0 };
  const saved = await h.call(`${path}/reactions`, { json: reaction, auth: h.naledi });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.data.message.reactions, [{ emoji: '❤️', count: 1, mine: true }]);
  const token = await h.token();
  assert.equal(
    (
      await h.call(`${path}/message-interactions/read`, {
        json: { targets: [target] },
        auth: token,
      })
    ).status,
    403,
  );
  assert.equal((await h.call(`${path}/reactions`, { json: reaction, auth: token })).status, 403);
  await h.call(`${path}/leave`, { json: { operationId: randomUUID() }, auth: h.naledi });
  assert.equal(
    (
      await h.call(`${path}/message-interactions/read`, {
        json: { targets: [target] },
        auth: h.naledi,
      })
    ).status,
    404,
  );
});

test('the Requests read is session-only, bounded, account-scoped and carries current ordinary-question state', async (t) => {
  const h = await household(t),
    { chatId } = await h.make('Request ledger');
  const run = h.runtime.store.beginRun(chatId, 'question')!;
  const request = h.runtime.conversationRequests.ask(
    'Which date works?',
    chatId,
    'question-fixture',
    run,
    'owner',
  );
  h.runtime.conversationRequests.bindRun(chatId, run, [
    fake<PiEntry>({ kind: 'botroom.input', data: { runId: run.id } }),
    {
      id: 54,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              id: 'question-fixture',
              name: 'ask_user',
              arguments: { questions: [{ question: 'Which date works?', options: [] }] },
            },
          ],
        },
      ],
    },
    {
      id: 55,
      kind: 'pi.tool-result',
      model: [
        {
          role: 'toolResult',
          toolName: 'ask_user',
          toolCallId: 'question-fixture',
          isError: false,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'ask_in_reply',
                requestId: `conversation-${request.id}`,
              }),
            },
          ],
        },
      ],
    },
  ]);
  h.runtime.store.finishRun(run.id, 'completed');
  const path = `/api/v1/chats/${chatId}/requests`;
  const shown = await h.call(path, { auth: h.owner });
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.deepEqual(
    [shown.body.data.total, shown.body.data.requests[0].id, shown.body.data.requests[0].status],
    [1, `conversation-${request.id}`, 'pending'],
  );
  const answer = h.runtime.store.beginRun(chatId, 'answer')!;
  h.runtime.conversationRequests.resolve(
    {
      id: request.id,
      status: 'answered',
      expectedRevision: 1,
      answerQuote: 'The 14th',
    },
    chatId,
    'answer-fixture',
    answer,
    'owner',
    'The 14th works.',
  );
  h.runtime.store.finishRun(answer.id, 'completed');
  const answered = await h.call(path, { auth: h.owner });
  assert.deepEqual(
    [answered.body.data.requests[0].status, answered.body.data.requests[0].answerable],
    ['answered', false],
  );
  assert.equal(
    (await h.call(path + '?offset=1&limit=1', { auth: h.owner })).body.data.requests.length,
    0,
  );
  for (const query of ['?offset=-1', '?limit=101', '?unexpected=1', '?offset=0&offset=1'])
    assert.equal((await h.call(path + query, { auth: h.owner })).status, 400);
  assert.equal((await h.call(path, { auth: h.naledi })).status, 404);
  assert.equal((await h.call(path)).status, 401);
  assert.equal((await h.call(path, { auth: await h.token() })).status, 403);
});

test('personal pins lead recent direct messages without private-account leakage or receipt replay moving them again', async (t) => {
  const h = await household(t);
  const alpha = await h.make('Alpha'),
    beta = await h.make('Beta'),
    gamma = await h.make('Gamma');
  const rows = async (auth: Headers) => (await h.call('/api/v1/state', { auth })).body.data.bots;
  const order = async (auth: Headers) => (await rows(auth)).map((row: { id: string }) => row.id);
  const at = Date.now() - 60_000;
  const message = (chatId: string, offset: number, authorKind = 'bot') => {
    const clock = t.mock.method(Date, 'now', () => at + offset);
    try {
      return h.runtime.store.journalAppend(
        chatId,
        'message',
        { text: 'A committed message' },
        { authorKind },
      );
    } finally {
      clock.mock.restore();
    }
  };
  const pin = (
    botId: string,
    pinned: boolean,
    expectedRevision: number,
    operationId: string = randomUUID(),
    auth: Headers = h.owner,
  ) =>
    h.call(`/api/v1/bots/${botId}/roster`, {
      auth,
      json: { pinned, expectedRevision, operationId },
    });
  message(alpha.chatId, 1000);
  message(beta.chatId, 2000);
  message(gamma.chatId, 3000);
  assert.deepEqual(await order(h.owner), [gamma.bot.id, beta.bot.id, alpha.bot.id]);
  assert.deepEqual(
    (await h.call('/api/v1/workspace', { auth: h.owner })).body.data.bots.map(
      (row: { id: string }) => row.id,
    ),
    await order(h.owner),
  );
  h.runtime.store.journalAppend(
    alpha.chatId,
    'message',
    { text: 'Private helper progress' },
    { authorKind: 'bot', helperRunId: 'helper-only' },
  );
  assert.deepEqual(
    await order(h.owner),
    [gamma.bot.id, beta.bot.id, alpha.bot.id],
    'helper output cannot move a direct conversation',
  );

  const account = (await h.call('/api/v1/workspace', { auth: h.naledi })).body.data.people.find(
    (person: { you: boolean }) => person.you,
  ).key;
  await h.call(`/api/v1/bots/${alpha.bot.id}/share`, {
    auth: h.owner,
    json: { person: account, shared: true, operationId: randomUUID() },
  });
  const memberDesk = await h.call('/api/v1/desks', {
    auth: h.naledi,
    json: { botId: alpha.bot.id },
  });
  assert.equal(memberDesk.status, 201);
  message(memberDesk.body.data.chatId, 50_000);
  assert.deepEqual(
    await order(h.owner),
    [gamma.bot.id, beta.bot.id, alpha.bot.id],
    'another account’s newer direct message cannot rank the owner’s roster',
  );
  assert.equal((await rows(h.naledi))[0].roster.lastMessageAt, at + 50_000);
  h.runtime.settingCards.request({ chatId: memberDesk.body.data.chatId, requestId: randomUUID() });
  assert.equal((await rows(h.naledi))[0].roster.signal, 'input');
  assert.equal(
    (await rows(h.owner)).find((row: { id: string }) => row.id === alpha.bot.id).roster.signal,
    null,
    'a private request cannot color another account’s dot',
  );

  const operationId = randomUUID();
  const first = await pin(alpha.bot.id, true, 0, operationId);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal((await pin(beta.bot.id, true, 0)).status, 200);
  message(gamma.chatId, 55_000, 'person');
  assert.deepEqual(await order(h.owner), [alpha.bot.id, beta.bot.id, gamma.bot.id]);
  assert.equal(
    (await rows(h.naledi))[0].roster.pinned,
    false,
    'sharing a bot never shares personal pins',
  );
  const ownPin = await pin(alpha.bot.id, true, 0, randomUUID(), h.naledi);
  assert.equal(ownPin.status, 200, 'the viewer can pin a visible shared bot without owning it');
  assert.equal((await pin(alpha.bot.id, false, 1)).status, 200);
  assert.deepEqual(await order(h.owner), [beta.bot.id, gamma.bot.id, alpha.bot.id]);
  const replay = await pin(alpha.bot.id, true, 0, operationId);
  assert.deepEqual(replay.body.data, first.body.data);
  assert.equal(
    (await rows(h.owner)).find((row: { id: string }) => row.id === alpha.bot.id).roster.pinned,
    false,
    'a replay returns its old receipt without undoing a later unpin',
  );
  assert.equal(
    (await pin(alpha.bot.id, false, 0, operationId)).status,
    409,
    'operation identity binds the exact input',
  );
  assert.equal(
    (await pin(beta.bot.id, false, 0)).status,
    409,
    'a stale device cannot overwrite a newer pin',
  );

  h.runtime.settingCards.request({ chatId: alpha.chatId, requestId: randomUUID() });
  assert.deepEqual(
    await order(h.owner),
    [beta.bot.id, alpha.bot.id, gamma.bot.id],
    'a bot that waits for the person leads the other bots, below the pins',
  );
  assert.deepEqual(
    await order(h.naledi),
    [alpha.bot.id],
    'another account’s waiting bots stay its own',
  );

  const read = await h.token({ scopes: ['read'], bots: [alpha.bot.id] });
  assert.deepEqual(await order(read), [alpha.bot.id]);
  assert.equal((await pin(alpha.bot.id, true, 2, randomUUID(), read)).status, 403);
  assert.equal((await pin(beta.bot.id, true, 0, randomUUID(), h.naledi)).status, 404);
  assert.equal(
    (
      await h.call(`/api/v1/bots/${alpha.bot.id}/roster`, {
        json: { operationId: randomUUID(), pinned: true, expectedRevision: 2 },
      })
    ).status,
    401,
  );
  assert.deepEqual(await order(h.owner), [beta.bot.id, alpha.bot.id, gamma.bot.id]);
});

test('state.read includes botComputers takeover state for the bot owner and omits it for non-owners and read tokens', async (t) => {
  const h = await household(t);
  const pa = await h.make('PA');
  h.runtime.cloud.manager.data.computers.push({
    id: 'comp-pa',
    role: 'primary',
    state: 'running',
    providerId: 'prov-pa',
    createOperation: undefined,
    generation: 1,
    dirty: false,
    lease: {
      leaseId: 'lease-pa',
      jobId: 'job-pa',
      rootId: 'root-pa',
      generation: 1,
      deadline: Date.now() + 60_000,
    },
    hardDeadline: Date.now() + 60_000,
    botId: pa.bot.id,
    hostId: 'host-1',
    needsHuman: {
      at: Date.now(),
      host: 'accounts.zoho.eu',
      reason: 'Sign into Zoho Mail with your admin account.',
      requested: true,
    },
  });

  const ownerState = await h.call('/api/v1/state', { auth: h.owner });
  assert.equal(ownerState.status, 200);
  assert.deepEqual(ownerState.body.data.botComputers[pa.bot.id], {
    state: 'running',
    host: null,
    controlledBy: 'bot',
    inUse: false,
    needsYou: true,
    needsReason: 'Sign into Zoho Mail with your admin account.',
  });

  const memberState = await h.call('/api/v1/state', { auth: h.naledi });
  assert.equal(memberState.status, 200);
  assert.equal(memberState.body.data.botComputers?.[pa.bot.id], undefined);

  const read = await h.token({ scopes: ['read'], bots: [pa.bot.id] });
  const tokenState = await h.call('/api/v1/state', { auth: read });
  assert.equal(tokenState.status, 200);
  assert.equal(tokenState.body.data.botComputers, undefined);
});
