import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { deskChat } from '../support/conversation-fixture.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage } from '@earendil-works/pi-ai';

type Listed = { id: string; access: { mine: boolean; limited: boolean; canSend: boolean } };

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function models(gate: Promise<unknown>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options) => {
    const last = JSON.stringify(context.messages.findLast((x) => x.role === 'user')?.content);
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    };
    if (last!.includes('slow')) {
      const abort = () => {
        const aborted: AssistantMessage = { ...message, stopReason: 'aborted', content: [] };
        stream.push({ type: 'error', reason: 'aborted', error: aborted });
        stream.end(aborted);
      };
      options?.signal?.addEventListener('abort', abort, { once: true });
      gate.then(finish, () => {});
    } else queueMicrotask(finish);
    return stream;
  };
  return m;
}

let shared: ReturnType<typeof build> | null = null;
async function build() {
  let release!: (value?: unknown) => void;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const dir = await mkdtemp(join(tmpdir(), 'botroom-sharing-'));
  const runtime = await createRuntime(dir, {
    models: models(gate),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-sharing-access-')), 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    release();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (pathname: string, input: object | null, cookie = '') =>
    viaV1(url, pathname, {
      method: input ? 'POST' : 'GET',
      headers: {
        ...(input ? { 'content-type': 'application/json', origin } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
  const json = async (...args: Parameters<typeof request>) => {
    const response = await request(...args);
    return { status: response.status, body: await response.json() };
  };
  const h = { runtime, access, request, json, release, url, close };
  return { ...h, ...(await signUp(h)) };
}
after(async () => {
  if (shared) await (await shared).close();
});
const household = async () => (shared ??= build());
const until = async (check: () => unknown) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out');
};

type Client = {
  url: string;
  request: (pathname: string, input: object | null, cookie?: string) => Promise<Response>;
  json: (pathname: string, input: object | null, cookie?: string) => Promise<{ body: unknown }>;
};

async function signUp(h: Client) {
  const owner = cookies(
    await fetch(h.url + '/api/access/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
      body: JSON.stringify({ name: 'Alex', password }),
    }),
  );
  const invite = (await h.json('/api/access/invite', { email: 'naledi@example.test' }, owner))
    .body as { url: string };
  const second = cookies(
    await h.request('/api/access/register', {
      invite: new URL(invite.url).hash.slice(8),
      name: 'Naledi',
      password,
    }),
  );
  const people = (
    (await h.json('/api/state', null, owner)).body as { people: { name: string; key: string }[] }
  ).people;
  const naledi = people.find((person) => person.name === 'Naledi')!.key;
  return { owner, second, naledi };
}

test('a bot owner shares a bot with a named person, who can then chat with it privately; only the owner can share', async (t) => {
  const h = await household(),
    { owner, second, naledi } = h;
  const chef = (await h.json('/api/v1/bots', { name: 'Chef', instructions: 'Meal plans.' }, owner))
    .body.data;
  assert.deepEqual(
    (await h.json('/api/state', null, second)).body.people.map(
      (p: { name: string; you: boolean }) => [p.name, p.you],
    ),
    [
      ['Alex', false],
      ['Naledi', true],
    ],
  );
  assert.deepEqual((await h.json('/api/state', null, second)).body.bots, []);
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: 'owner', shared: true, operationId: randomUUID() },
        second,
      )
    ).status,
    404,
  );
  for (const person of ['owner', 'account:nobody'])
    assert.equal(
      (
        await h.json(
          `/api/v1/bots/${chef.id}/share`,
          { person, shared: true, operationId: randomUUID() },
          owner,
        )
      ).status,
      400,
      person,
    );
  const operationId = randomUUID();
  const shared = await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: naledi, shared: true, operationId },
    owner,
  );
  assert.equal(shared.status, 200);
  assert.equal(shared.body.data.changed, true);
  assert.deepEqual(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: naledi, shared: true, operationId },
        owner,
      )
    ).body.data,
    shared.body.data,
  );
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: naledi, shared: false, operationId },
        owner,
      )
    ).status,
    400,
  );
  const theirs = (await h.json('/api/state', null, second)).body.bots.find(
    (bot: Listed) => bot.id === chef.id,
  );
  assert.deepEqual(theirs.access, {
    mine: false,
    owner: 'Alex',
    sharedWith: [{ key: naledi, name: 'Naledi' }],
    limited: false,
    groupOnly: false,
  });
  assert.equal(
    (await h.json('/api/state', null, owner)).body.bots.find((bot: Listed) => bot.id === chef.id)
      .access.mine,
    true,
  );
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: 'owner', shared: false, operationId: randomUUID() },
        second,
      )
    ).status,
    403,
  );
  assert.equal(
    (await h.json(`/api/v1/bots/${chef.id}/rename`, { name: 'Mine now' }, second)).status,
    403,
  );
  const chat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, second));
  assert.equal(
    (
      await h.json(
        '/api/messages',
        { chatId: chat.id, content: 'Plan a surprise dinner', requestId: randomUUID() },
        second,
      )
    ).status,
    202,
  );
  assert.ok(
    !(await h.json('/api/state', null, owner)).body.chats.some((c: Listed) => c.id === chat.id),
  );
  for (const cookie of [owner, second]) {
    const rows = (await h.json('/api/state', null, cookie)).body.sharingAudit;
    assert.deepEqual(
      rows.map((r: { subject: string; action: string; actorName: string; personName: string }) => [
        r.subject,
        r.action,
        r.actorName,
        r.personName,
      ]),
      [['bot', 'shared', 'Alex', 'Naledi']],
    );
  }
  assert.throws(
    () => h.runtime.store.db.prepare("UPDATE sharing_audit SET action='forged'").run(),
    /append-only/,
  );
});

test('unsharing a bot stops the other person’s work at once and leaves their chat readable but read-only', async (t) => {
  const h = await household(),
    { owner, second, naledi } = h;
  const chef = (
    await h.json('/api/v1/bots', { name: 'Pantry', instructions: 'Meal plans.' }, owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: naledi, shared: true, operationId: randomUUID() },
    owner,
  );
  const chat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, second));
  assert.equal(
    (
      await h.json(
        '/api/messages',
        { chatId: chat.id, content: 'slow: plan a month of dinners', requestId: randomUUID() },
        second,
      )
    ).status,
    202,
  );
  await until(() => h.runtime.store.run(chat.id)?.status === 'running');
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: naledi, shared: false, operationId: randomUUID() },
        owner,
      )
    ).body.data.changed,
    true,
  );
  assert.equal(h.runtime.store.run(chat.id), undefined, 'her run was stopped');
  assert.equal(h.runtime.store.latestRun(chat.id)!.status, 'cancelled');
  const state = (await h.json('/api/state', null, second)).body;
  assert.equal(
    state.bots.find((bot: Listed) => bot.id === chef.id).access.limited,
    true,
    'listed only for the chat she still has',
  );
  assert.equal(
    state.chats.find((c: Listed) => c.id === chat.id).access.canSend,
    false,
    'she still has her chat, to read',
  );
  assert.equal(
    (await h.json('/api/v1/desks', { botId: chef.id }, second)).status,
    404,
    'but no conversation of her own with it',
  );
  assert.deepEqual(
    (
      await h.json(
        '/api/messages',
        { chatId: chat.id, content: 'hello?', requestId: randomUUID() },
        second,
      )
    ).body,
    { error: 'Chat is unavailable to this account.' },
  );
});
