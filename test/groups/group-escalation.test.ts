import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { GROUP_ESCALATION_RULE } from '../../server/groups/group-note.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Push = { endpoint: string; payload: { kind: string; botName: string; url: string } };
type State = { inputs: string[]; prompts: string[]; says: [string, string][]; sent: Push[] };
type Household = Awaited<ReturnType<typeof build>>;
type Item = { id: string; kind: string; waitingOn?: string[] };

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
const until = async (predicate: () => unknown) => {
  while (!(await predicate())) await tick();
};

function models(state: State) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const user = context.messages.findLast((x) => x.role === 'user');
    const input =
      typeof user?.content === 'string'
        ? user.content
        : (user?.content ?? []).map((c: { type: string; text?: string }) => c.text ?? '').join('');
    state.inputs.push(input);
    state.prompts.push(JSON.stringify([context.systemPrompt ?? '', context.messages]));
    const said = state.says.find(([key]) => input.includes(key))?.[1];
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: said ?? 'Noted.' }],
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
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const state: State = { inputs: [], prompts: [], says: [], sent: [] };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-escalation-'));
  const runtime = await createRuntime(dir, {
    models: models(state),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'a-test-secret-that-is-long-enough',
    dreamGenerate: async () => '{"notes":[],"reason":"nothing new"}',
    push: {
      send: fake<NonNullable<NonNullable<RuntimeOptions['push']>['send']>>(
        async (subscription, payload) => {
          state.sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
          return { statusCode: 201 };
        },
      ),
    },
  });
  const accessPath = join(
    mkdtempSync(join(tmpdir(), 'botroom-escalation-access-')),
    'access.sqlite',
  );
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  runtime.push.sessionActive = () => true;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (pathname: string, input: unknown, cookie = '', headers = {}) =>
    viaV1(url, pathname, {
      method: input ? 'POST' : 'GET',
      headers: {
        ...(input ? { 'content-type': 'application/json', origin } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
  const json = async (...args: Parameters<typeof request>) => {
    const response = await request(...args);
    return { status: response.status, body: await response.json() };
  };
  const owner = cookies(
    await request('/api/access/register', { name: 'Alex', password }, '', {
      'tailscale-user-login': ownerLogin,
    }),
  );
  const join2 = async (email: string, name: string) => {
    const invite = (await json('/api/access/invite', { email }, owner)).body;
    return cookies(
      await request('/api/access/register', {
        invite: new URL(invite.url).hash.slice(8),
        name,
        password,
      }),
    );
  };
  const naledi = await join2('naledi@example.test', 'Naledi');
  const people = (await json('/api/state', null, owner)).body.people;
  const key = (name: string) =>
    people.find((person: { name: string; key: string }) => person.name === name).key;
  const keys = { owner: key('Alex'), naledi: key('Naledi') };
  const phone = (account: string) => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const endpoint = `https://fcm.googleapis.com/send/${encodeURIComponent(account)}`;
    runtime.push.subscribe(account, 'session', {
      endpoint,
      keys: {
        p256dh: ecdh.getPublicKey().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    });
    return endpoint;
  };
  const phones = { owner: phone(keys.owner), naledi: phone(keys.naledi) };
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
  return { runtime, state, json, owner, naledi, keys, phones, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function household() {
  shared ??= build();
  const h = await shared;
  h.state.says.length = 0;
  return h;
}

const transcript = async (h: Household, groupId: string, cookie: string) =>
  (await h.json(`/api/groups/transcript?group=${groupId}`, null, cookie)).body;
const escalations = async (h: Household, cookie: string) =>
  (await h.json('/api/v1/attention', null, cookie)).body.data.items.filter(
    (item: Item) => item.kind === 'escalation',
  );
const count = async (h: Household, cookie: string) =>
  (await h.json('/api/v1/state', null, cookie)).body.data.attention.count;
type Waiting = { label: string; count: number; chatId: string; card: string | null } | null;
type Roster = { signal: string | null; waiting: Waiting };
const workspace = async (h: Household, cookie: string) =>
  (await h.json('/api/v1/workspace', null, cookie)).body.data as {
    bots: { id: string; roster?: Roster }[];
    groups: { id: string; roster: Roster }[];
    attention: { count: number };
  };
const groupRow = async (h: Household, groupId: string, cookie: string) =>
  (await workspace(h, cookie)).groups.find((group) => group.id === groupId)!.roster;
const rowsAddUp = async (h: Household, cookie: string) => {
  const shown = await workspace(h, cookie);
  const rows = [...shown.bots, ...shown.groups].reduce(
    (sum, row) => sum + (row.roster?.waiting?.count ?? 0),
    0,
  );
  assert.equal(shown.attention.count, rows, 'the count is the sum of the rows');
  assert.equal(await count(h, cookie), rows, 'the apps read the same count');
  return rows;
};
const pushesTo = (h: Household, endpoint: string) =>
  h.state.sent.filter((push) => push.endpoint === endpoint);

async function room(h: Household, name: string, botName: string) {
  const bot = (await h.json('/api/v1/bots', { name: botName, instructions: 'Quotes.' }, h.owner))
    .body.data;
  const groupId = (
    await h.json(
      '/api/groups',
      {
        name,
        people: [h.keys.naledi],
        botIds: [bot.id],
        persistent: false,
        actionId: randomUUID(),
      },
      h.owner,
    )
  ).body.id;
  const ask = async (content: string, cookie = h.owner) => {
    const before = h.runtime.groups.backingChat(groupId, bot.id)
      ? h.runtime.store.latestRun(h.runtime.groups.backingChat(groupId, bot.id)!)?.id
      : null;
    assert.equal(
      (
        await h.json(
          '/api/groups/message',
          { groupId, content, addressed: [bot.id], requestId: randomUUID() },
          cookie,
        )
      ).status,
      202,
    );
    await until(() => {
      const chatId = h.runtime.groups.backingChat(groupId, bot.id),
        run = chatId ? h.runtime.store.latestRun(chatId) : null;
      return (
        run &&
        run.id !== before &&
        run.status === 'completed' &&
        !h.runtime.groups.queued(groupId).length
      );
    });
  };
  return { bot, groupId, ask };
}

test('rung 8: a bot that names a member at the start of a line puts one row in that person’s attention list, pushes to her alone, and marks the reply', async () => {
  const h = await household();
  const { bot, groupId, ask } = await room(h, 'Weekend at Mum’s', 'Quill');
  h.state.says.push([
    'zq-quotes',
    'Two quotes came back.\n@Naledi the two quotes disagree, which one stands?\nI showed @Alex the first one.\n@Thandi might know too.',
  ]);
  const sentBefore = h.state.sent.length,
    promptsBefore = h.state.prompts.length;
  await ask('@Quill compare the plumber quotes zq-quotes');
  assert.ok(
    h.state.prompts.slice(promptsBefore).every((prompt) => prompt.includes(GROUP_ESCALATION_RULE)),
    'every group turn carries the escalation rule',
  );
  await until(async () => (await escalations(h, h.naledi)).length === 1);

  const [row] = await escalations(h, h.naledi);
  const reply = (await transcript(h, groupId, h.naledi)).items.find(
    (item: Item) => item.kind === 'bot',
  );
  assert.equal(row.groupId, groupId);
  assert.equal(row.reply, reply.id);
  assert.equal(row.chatId, h.runtime.groups.backingChat(groupId, bot.id));
  assert.deepEqual(await escalations(h, h.owner), []);
  assert.equal(await count(h, h.naledi), 1);
  assert.equal(await count(h, h.owner), 0);

  assert.deepEqual(await groupRow(h, groupId, h.naledi), {
    signal: 'input',
    waiting: { label: 'Quill asks you', count: 1, chatId: row.chatId, card: reply.id },
  });
  assert.equal((await groupRow(h, groupId, h.owner)).waiting, null);
  assert.equal(await rowsAddUp(h, h.naledi), 1);
  assert.equal(await rowsAddUp(h, h.owner), 0);

  await until(() => pushesTo(h, h.phones.naledi).length === 1);
  const fresh = h.state.sent.slice(sentBefore);
  assert.deepEqual(
    fresh.filter((push) => push.payload.kind === 'escalation').map((push) => push.endpoint),
    [h.phones.naledi],
  );
  assert.deepEqual(
    pushesTo(h, h.phones.naledi).map((push) => push.payload.kind),
    ['escalation'],
  );
  const [{ payload }] = pushesTo(h, h.phones.naledi) as [Push];
  assert.equal(payload.kind, 'escalation');
  assert.equal(payload.botName, 'Quill');
  assert.equal(
    payload.url,
    `/g/${encodeURIComponent(groupId)}?card=${encodeURIComponent(reply.id)}`,
  );
  assert.ok(
    !/quotes|plumber|disagree/i.test(JSON.stringify(payload)),
    'a push never carries the reply’s words',
  );

  for (const cookie of [h.owner, h.naledi]) {
    const bots = (await transcript(h, groupId, cookie)).items.filter(
      (item: Item) => item.kind === 'bot',
    );
    assert.deepEqual(
      bots.map((item: Item) => item.waitingOn),
      [['Naledi']],
    );
  }
  assert.deepEqual((await transcript(h, groupId, h.owner)).status, []);

  await ask('@Quill thanks zq-plain');
  assert.equal((await escalations(h, h.naledi)).length, 1);
  assert.equal(h.state.sent.filter((push) => push.payload.kind === 'escalation').length, 1);

  assert.equal(
    (
      await h.json(
        '/api/groups/message',
        { groupId, content: 'Naledi, your call', requestId: randomUUID() },
        h.owner,
      )
    ).status,
    202,
  );
  assert.equal((await escalations(h, h.naledi)).length, 1);
  assert.equal(
    (
      await h.json(
        '/api/groups/message',
        { groupId, content: 'The second one stands.', requestId: randomUUID() },
        h.naledi,
      )
    ).status,
    202,
  );
  assert.deepEqual(await escalations(h, h.naledi), []);
  assert.equal(await count(h, h.naledi), 0);
  assert.equal((await groupRow(h, groupId, h.naledi)).waiting, null);
  assert.ok(
    (await transcript(h, groupId, h.owner)).items
      .filter((item: Item) => item.kind === 'bot')
      .every((item: Item) => !item.waitingOn?.length),
  );
});

test('rung 8: an escalation clears when the group closes, and a person who left the room, or a bot, is never escalated to', async () => {
  const h = await household();
  const { groupId, ask } = await room(h, 'Garden', 'Sprig');
  h.state.says.push(['zq-owner', '@Alex which bed gets the tomatoes?']);
  await ask('@Sprig where do the tomatoes go zq-owner', h.naledi);
  await until(async () => (await escalations(h, h.owner)).length === 1);
  const [mention] = await escalations(h, h.owner);
  const context = (await h.json('/api/v1/attention', null, h.owner)).body.data.context;
  const result = await h.json(
    '/api/v1/attention/seen',
    { context, chatId: mention.chatId, runId: mention.target },
    h.owner,
  );
  assert.equal(result.body.data.saved, true);
  assert.deepEqual(await escalations(h, h.owner), []);
  assert.equal((await groupRow(h, groupId, h.owner)).waiting, null);
  assert.equal(h.runtime.groups.openEscalations(groupId).length, 1);
  h.runtime.store.db
    .prepare('UPDATE groups SET lastActivity=? WHERE id=?')
    .run(Date.now() - 4 * 86_400_000, groupId);
  const closed = await h.runtime.groupCloser.sweep();
  assert.deepEqual(
    closed.filter((result) => result.groupId === groupId).map((result) => result.result),
    ['archived'],
  );
  assert.deepEqual(await escalations(h, h.owner), []);
  assert.ok(
    (await transcript(h, groupId, h.owner)).items
      .filter((item: Item) => item.kind === 'bot')
      .every((item: Item) => !item.waitingOn?.length),
  );
  h.runtime.groupCloser.restore(h.keys.owner, groupId, () => 'Alex');
  assert.deepEqual(await escalations(h, h.owner), []);

  assert.equal(
    (await h.json('/api/groups/leave', { groupId, actionId: randomUUID() }, h.naledi)).status,
    200,
  );
  const sentBefore = h.state.sent.length;
  h.state.says.push(['zq-left', '@Naledi could check the soil.\n@Sprig will water on Friday.']);
  await ask('@Sprig who checks the soil zq-left');
  assert.deepEqual(await escalations(h, h.naledi), []);
  assert.deepEqual(await escalations(h, h.owner), []);
  assert.equal(
    (
      h.runtime.store.db
        .prepare(
          'SELECT COUNT(*) AS n FROM group_escalations WHERE groupId=? AND clearedAt IS NULL',
        )
        .get(groupId) as { n: number }
    ).n,
    0,
  );
  assert.deepEqual(
    h.state.sent.slice(sentBefore).filter((push) => push.payload.kind === 'escalation'),
    [],
  );
  assert.ok(
    (await transcript(h, groupId, h.owner)).items
      .filter((item: Item) => item.kind === 'bot')
      .every((item: Item) => !item.waitingOn?.length),
  );
});

test('a decision in a group waits on the group’s row of the person who asked, and the read of the room settles its failure', async () => {
  const h = await household();
  const { bot, groupId, ask } = await room(h, 'Kitchen', 'Basil');
  h.state.says.push(['zq-decide', 'I can order the tiles.']);
  await ask('@Basil order the tiles zq-decide', h.naledi);
  const thread = h.runtime.groups.backingChat(groupId, bot.id)!;
  const latest = h.runtime.store.latestRun(thread)!;
  const card = h.runtime.policy.request({
    chatId: thread,
    requestKey: 'tiles',
    payload: { kind: 'preference' },
    deadline: Date.now() + 60_000,
  });
  assert.deepEqual(await groupRow(h, groupId, h.naledi), {
    signal: 'approval',
    waiting: { label: 'Basil needs your approval', count: 1, chatId: thread, card: null },
  });
  assert.equal((await groupRow(h, groupId, h.owner)).waiting, null, 'it waits on Naledi alone');
  const before = await workspace(h, h.naledi);
  assert.equal(
    before.bots.find((row) => row.id === bot.id)?.roster?.waiting ?? null,
    null,
    'and not on the bot’s row',
  );
  await rowsAddUp(h, h.naledi);
  await rowsAddUp(h, h.owner);
  h.runtime.store.db.prepare("UPDATE policy_cards SET status='denied' WHERE id=?").run(card!.id);
  h.runtime.store.db.prepare("UPDATE runs SET status='failed' WHERE id=?").run(latest.id);
  assert.deepEqual(await groupRow(h, groupId, h.naledi), {
    signal: 'failure',
    waiting: { label: 'Basil couldn’t finish', count: 1, chatId: thread, card: null },
  });
  await rowsAddUp(h, h.naledi);
  assert.equal((await h.json('/api/groups/read', { groupId }, h.naledi)).status, 200);
  assert.deepEqual(await groupRow(h, groupId, h.naledi), { signal: null, waiting: null });
  assert.equal((await groupRow(h, groupId, h.owner)).signal, 'failure', 'only for the reader');
});

test('a decision in a group stays with the person whose request raised it after someone else asks the same bot', async () => {
  const h = await household();
  const { bot, groupId, ask } = await room(h, 'Garden', 'Sage');
  await ask('@Sage price the seedlings zq-seedlings', h.naledi);
  const thread = h.runtime.groups.backingChat(groupId, bot.id)!;
  const raised = h.runtime.store.latestRun(thread)!;
  h.runtime.policy.request({
    chatId: thread,
    requestKey: 'seedlings',
    payload: { kind: 'tool', rootRunId: raised.rootRunId },
    deadline: Date.now() + 60_000,
  });
  await ask('@Sage what time is it zq-time', h.owner);
  assert.equal((await groupRow(h, groupId, h.naledi)).signal, 'approval');
  assert.equal(
    (await groupRow(h, groupId, h.owner)).waiting,
    null,
    'it does not move to the owner',
  );
  const pending = async (cookie: string) =>
    (
      (await h.json('/api/v1/attention', null, cookie)).body.data.chats as {
        chatId: string;
        pending: number;
        actionable: number;
      }[]
    ).find((row) => row.chatId === thread);
  assert.deepEqual(
    {
      pending: (await pending(h.naledi))?.pending,
      actionable: (await pending(h.naledi))?.actionable,
    },
    { pending: 1, actionable: 1 },
  );
  assert.deepEqual(
    {
      pending: (await pending(h.owner))?.pending,
      actionable: (await pending(h.owner))?.actionable,
    },
    { pending: 0, actionable: 0 },
    'the owner’s counts leave out a card they cannot see',
  );
  await rowsAddUp(h, h.naledi);
  await rowsAddUp(h, h.owner);
});

test('Mark all as read marks a group only through what the page showed, and the same request again changes nothing', async () => {
  const h = await household();
  const { groupId, ask } = await room(h, 'Allotment', 'Fennel');
  await ask('@Fennel how are the beans zq-beans', h.naledi);
  type Shown = { id: string; unread: number; lastMessageId: number; botReplyAt: number | null };
  const shown = async () =>
    (await h.json('/api/v1/workspace', null, h.owner)).body.data.groups.find(
      (group: Shown) => group.id === groupId,
    ) as Shown;
  const seen = await shown();
  assert.equal(seen.unread, 2, 'a message and a reply');
  await ask('@Fennel and the peas zq-peas', h.naledi);
  const context = (await h.json('/api/v1/attention', null, h.owner)).body.data.context;
  const markAll = (group: Shown) =>
    h.json(
      '/api/v1/attention/read-through',
      {
        through: 1,
        context,
        groups: [{ groupId, through: group.lastMessageId, replyAt: group.botReplyAt ?? 0 }],
      },
      h.owner,
    );
  assert.equal((await markAll(seen)).status, 200);
  assert.equal((await shown()).unread, 2, 'the newer message and reply stay unread');
  assert.equal((await markAll(seen)).status, 200);
  assert.equal((await shown()).unread, 2, 'a retry changes nothing');
  assert.equal((await markAll(await shown())).status, 200);
  assert.equal((await shown()).unread, 0);
});
