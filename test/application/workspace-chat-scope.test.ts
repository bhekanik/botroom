import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import {
  WORKSPACE_ACCOUNT_FIELDS,
  WORKSPACE_CHAT_ATTENTION_FIELDS,
} from '../../contracts/index.ts';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';

type Headers = Record<string, string>;
type Call = { json?: unknown; auth?: Headers; method?: string };

const origin = 'http://localhost:4334';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9275';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function expectedChatScope(full: Record<string, unknown>) {
  const scoped: Record<string, unknown> = { ...full };
  for (const field of WORKSPACE_ACCOUNT_FIELDS) delete scoped[field];
  const attention = full.attention as Record<string, unknown> | undefined;
  if (attention) {
    scoped.attention = Object.fromEntries([
      ['context', attention.context],
      ...WORKSPACE_CHAT_ATTENTION_FIELDS.map((field) => [field, attention[field] ?? []]),
    ]);
  }
  return scoped;
}

async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-chat-scope-'));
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
  return { call, owner, naledi, runtime, url };
}

test('scope=chat matches a sliced full workspace read for owner and member, writes nothing, and refuses hidden chats', async (t) => {
  const h = await household(t);
  const bot = (
    await h.call('/api/v1/bots', {
      json: { name: 'ScopedBot', instructions: 'Help clearly.' },
      auth: h.owner,
    })
  ).body.data;
  const ownerDesk = (await h.call('/api/v1/desks', { json: { botId: bot.id }, auth: h.owner })).body
    .data;
  const people = (await h.call('/api/v1/workspace', { auth: h.owner })).body.data.people as {
    key: string;
    email: string;
  }[];
  const nalediKey = people.find((p) => p.email === 'naledi@example.test')!.key;
  const shareRes = await h.call(`/api/v1/bots/${encodeURIComponent(bot.id)}/share`, {
    json: { person: nalediKey, shared: true, operationId: randomUUID() },
    auth: h.owner,
  });
  assert.equal(shareRes.status, 200, JSON.stringify(shareRes.body));
  const memberDesk = (await h.call('/api/v1/desks', { json: { botId: bot.id }, auth: h.naledi }))
    .body.data;

  const { store } = h.runtime;
  const overdue = store.beginRun(ownerDesk.chatId, randomUUID());
  store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, overdue.id);
  const card = h.runtime.policy.request({
    chatId: ownerDesk.chatId,
    requestKey: randomUUID(),
    payload: { kind: 'job', jobId: 'overdue-fixture' },
    deadline: Date.now() + 60_000,
  });
  store.db.prepare('UPDATE policy_cards SET deadline=? WHERE id=?').run(Date.now() - 1, card.id);
  const totalChanges = () => store.db.prepare('SELECT total_changes() AS n').get()!.n;
  const persistedStatus = () =>
    store.db.prepare('SELECT status FROM runs WHERE id=?').get(overdue.id)!.status;

  h.runtime.knowledge.remember(bot.id, 'Shared fact', 'Visible note body', [], 'owner');
  h.runtime.knowledge.remember(bot.id, 'Member note', 'Only for Naledi', [], nalediKey);
  h.runtime.store.db
    .prepare('INSERT INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,?,?,?)')
    .run(ownerDesk.chatId, JSON.stringify(['e1', 0]), 'reply', Date.now() - 5000);
  h.runtime.store.db
    .prepare('INSERT INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,?,?,?)')
    .run(memberDesk.chatId, JSON.stringify(['e2', 0]), 'reply', Date.now() - 4000);

  const before = totalChanges();
  const other = await h.call(
    `/api/v1/workspace?chat=${encodeURIComponent(memberDesk.chatId)}&scope=chat&transcript=none`,
    { auth: h.naledi },
  );
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.equal(totalChanges(), before, 'a scoped workspace read must perform zero DB writes');
  const full = await h.call('/api/v1/workspace', { auth: h.owner });
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.equal(totalChanges(), before, 'a full workspace read must perform zero DB writes');
  const overdueRow = full.body.data.chats.find(
    (chat: { id: string }) => chat.id === ownerDesk.chatId,
  );
  assert.equal(overdueRow.lastRunStatus, 'expired');
  assert.equal(store.run(ownerDesk.chatId), undefined);
  assert.equal(store.latestRun(ownerDesk.chatId)?.status, 'expired');
  assert.equal(persistedStatus(), 'running');
  assert.equal(totalChanges(), before, 'store run reads must perform zero DB writes');

  for (const [label, auth, chatId] of [
    ['owner', h.owner, ownerDesk.chatId],
    ['member', h.naledi, memberDesk.chatId],
  ] as const) {
    for (const extra of ['', '&transcript=none']) {
      const before = totalChanges();
      const fullRes = await h.call(`/api/v1/workspace?chat=${encodeURIComponent(chatId)}${extra}`, {
        auth,
      });
      assert.equal(fullRes.status, 200, `${label} full ${extra}`);
      assert.equal(totalChanges(), before, `${label} full GET must perform zero DB writes`);
      if (label === 'owner') {
        const expiredCard = fullRes.body.data.policyCards.find(
          (row: { id: string }) => row.id === card.id,
        );
        assert.equal(expiredCard?.status, 'expired');
      }
      const scopedRes = await h.call(
        `/api/v1/workspace?chat=${encodeURIComponent(chatId)}&scope=chat${extra}`,
        { auth },
      );
      assert.equal(scopedRes.status, 200, `${label} scoped ${extra}`);
      assert.equal(totalChanges(), before, `${label} scope=chat must perform zero DB writes`);
      assert.deepStrictEqual(
        scopedRes.body.data,
        expectedChatScope(fullRes.body.data),
        `${label} scope=chat mismatch (${extra || 'with transcript'})`,
      );
    }
  }

  const forbidden = await h.call(
    `/api/v1/workspace?chat=${encodeURIComponent(ownerDesk.chatId)}&scope=chat`,
    { auth: h.naledi },
  );
  assert.equal(forbidden.status, 404);
  const missing = await h.call('/api/v1/workspace?chat=does-not-exist&scope=chat', {
    auth: h.owner,
  });
  assert.equal(missing.status, 404);

  const overdueForStop = h.runtime.store.beginRun(ownerDesk.chatId, 'overdue-stop-req')!;
  h.runtime.store.db
    .prepare('UPDATE runs SET deadline=? WHERE id=?')
    .run(Date.now() - 1, overdueForStop.id);
  const stopRes = await h.call(`/api/v1/runs/${encodeURIComponent(overdueForStop.id)}/stop`, {
    method: 'POST',
    auth: h.owner,
    json: { operationId: randomUUID() },
  });
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.body.data.status, 'already_terminal');

  const liveRun = h.runtime.store.beginRun(ownerDesk.chatId, 'encoding-406-req')!;
  const opId = randomUUID();
  const changesBeforeStop = totalChanges();
  const rejected = await fetch(`${h.url}/api/v1/runs/${encodeURIComponent(liveRun.id)}/stop`, {
    method: 'POST',
    headers: {
      ...h.owner,
      origin,
      'content-type': 'application/json',
      'accept-encoding': '*;q=0',
    },
    body: JSON.stringify({ operationId: opId }),
  });
  assert.equal(rejected.status, 406);
  assert.equal(rejected.headers.get('vary'), 'Accept-Encoding');
  assert.equal(await rejected.text(), '');
  assert.equal(h.runtime.store.runById(liveRun.id)?.status, 'running');
  assert.equal(totalChanges(), changesBeforeStop);

  const enrollment = h.runtime.execution.createEnrollment({ capabilities: [], botIds: ['*'] });
  const changesBeforeProgress = totalChanges();
  const rejectedProgress = await fetch(`${h.url}/api/worker/enroll/progress`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'accept-encoding': '*;q=0',
    },
    body: JSON.stringify({ code: enrollment.code, step: 'helper_downloaded' }),
  });
  assert.equal(rejectedProgress.status, 406);
  assert.equal(rejectedProgress.headers.get('vary'), 'Accept-Encoding');
  assert.equal(await rejectedProgress.text(), '');
  assert.equal(totalChanges(), changesBeforeProgress);

  const sseAbort = new AbortController();
  const eventsRes = await fetch(`${h.url}/api/v1/events`, {
    headers: {
      ...h.owner,
      'accept-encoding': '*;q=0',
    },
    signal: sseAbort.signal,
  });
  assert.equal(eventsRes.status, 200);
  assert.match(eventsRes.headers.get('content-type') ?? '', /^text\/event-stream/);
  sseAbort.abort();

  const missingPrefetch = await fetch(
    `${h.url}/api/v1/workspace?chat=missing-r6-prefetch&scope=chat`,
    {
      headers: {
        ...h.owner,
        'botroom-prefetch': '1',
        'accept-encoding': '*;q=0',
      },
    },
  );
  assert.equal(missingPrefetch.status, 204);

  const createdToken = await h.call('/api/v1/tokens', {
    auth: h.owner,
    json: { name: 'Prefetch read-only check', scopes: ['read'], bots: null, days: 1 },
  });
  assert.equal(createdToken.status, 201);
  assert.equal(typeof createdToken.body.data.token, 'string');
  const tokenAuth = { authorization: `Bearer ${createdToken.body.data.token}` };
  const existingPrefetch = await fetch(
    `${h.url}/api/v1/workspace?chat=${encodeURIComponent(ownerDesk.chatId)}&scope=chat`,
    {
      headers: {
        ...tokenAuth,
        'botroom-prefetch': '1',
        'accept-encoding': '*;q=0',
      },
    },
  );
  assert.equal(existingPrefetch.status, 406);
  const listed = await h.call('/api/v1/tokens', { auth: h.owner });
  assert.equal(listed.status, 200);
  const tokenRow = (listed.body.data.tokens as { id: string; lastUsed: number | null }[]).find(
    (row) => row.id === createdToken.body.data.id,
  );
  assert.equal(tokenRow?.lastUsed, null);
  const normalBearer = await fetch(`${h.url}/api/v1/bots`, { headers: tokenAuth });
  assert.equal(normalBearer.status, 200);
  const afterNormal = await h.call('/api/v1/tokens', { auth: h.owner });
  assert.notEqual(
    (afterNormal.body.data.tokens as { id: string; lastUsed: number | null }[]).find(
      (row) => row.id === createdToken.body.data.id,
    )?.lastUsed,
    null,
  );

  const freshBot = (
    await h.call('/api/v1/bots', {
      json: { name: 'Fresh Prefetch Bot', instructions: 'Help clearly.' },
      auth: h.owner,
    })
  ).body.data;
  const freshDesk = (await h.call('/api/v1/desks', { json: { botId: freshBot.id }, auth: h.owner }))
    .body.data;
  const lifeCount = () =>
    (
      h.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM conversation_life WHERE chatId=?')
        .get(freshDesk.chatId) as { n: number }
    ).n;
  assert.equal(lifeCount(), 0);
  const changesBeforeFreshPrefetch = totalChanges();
  const freshPrefetch = await fetch(
    `${h.url}/api/v1/workspace?chat=${encodeURIComponent(freshDesk.chatId)}&scope=chat`,
    {
      headers: {
        ...h.owner,
        'botroom-prefetch': '1',
        'accept-encoding': '*;q=0',
      },
    },
  );
  assert.equal(freshPrefetch.status, 406);
  assert.equal(lifeCount(), 0);
  assert.equal(totalChanges(), changesBeforeFreshPrefetch);
});
