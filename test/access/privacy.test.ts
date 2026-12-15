import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { Store } from '../../server/store/store.ts';
import { Privacy } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createAccess } from '../../server/access/index.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { BusEvent } from '../../server/notifications/index.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type ModelCall = { input: string; system: string; results: ToolResultMessage[] };
type SeenEvent = Omit<BusEvent, 'data'> & {
  data: { chatId?: string | null; activity?: { chatId: string | null; state: string } };
};

const B = 'account:b-account';

function models(plans: Map<string, ScriptedCall[]>, calls: ModelCall[] = []) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const system = [
      context.systemPrompt ?? '',
      ...context.messages
        .filter((x) => x.role === 'system')
        .map((x) => JSON.stringify([x.content, x.sections])),
    ].join('\n');
    calls.push({ input, system, results });
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const step = plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: step
        ? [{ type: 'toolCall', id: randomUUID(), name: step[0], arguments: step[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: step ? 'toolUse' : 'stop',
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
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}
const resultText = (call: ModelCall | undefined) =>
  call?.results
    .at(-1)
    ?.content?.map((c) => (c as { text?: string }).text)
    .join('') ?? '';

test('a chat or bot with no ownership row is the owner’s alone: it fails closed', () => {
  const store = new Store(':memory:');
  const privacy = new Privacy(store);
  const bot = store.createBot({ name: 'Unplaced', instructions: 'x', provider: 'p', model: 'm' });
  store.addChat('unplaced', bot.id, 'Unplaced');
  assert.equal(privacy.canSeeChat('owner', 'unplaced'), true);
  assert.equal(privacy.canSeeChat(B, 'unplaced'), false);
  assert.equal(privacy.canSeeBot(B, bot.id), false);
  assert.equal(privacy.canSeeChat('owner', 'no-such-chat'), false);
});

test('inside a read scope, a share or an unshare is seen by the next check', () => {
  const store = new Store(':memory:');
  const privacy = new Privacy(store);
  const bot = store.createBot({ name: 'Scoped', instructions: 'x', provider: 'p', model: 'm' });
  const change = (shared: boolean) =>
    privacy.share({
      subject: 'bot',
      id: bot.id,
      person: B,
      shared,
      actor: 'owner',
      actionId: randomUUID(),
    });
  store.reads.during(() => {
    assert.equal(privacy.canSeeBot(B, bot.id), false);
    change(true);
    assert.equal(privacy.canSeeBot(B, bot.id), true);
    change(false);
    assert.equal(privacy.canSeeBot(B, bot.id), false);
  });
});

let shared: ReturnType<typeof build> | null = null;
async function build() {
  const plans = new Map<string, ScriptedCall[]>(),
    calls: ModelCall[] = [],
    dreamInputs: unknown[] = [],
    cleanups: (() => Promise<void>)[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'botroom-privacy-'));
  const runtime = await createRuntime(dir, {
    models: models(plans, calls),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    dreamGenerate: async ({ input }) => {
      dreamInputs.push(input);
      return '{"notes":[],"reason":"ok"}';
    },
  });
  const close = async () => {
    for (const cleanup of cleanups) await cleanup();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const send = async (chatId: string, text: string, account: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  return { runtime, plans, calls, dreamInputs, cleanups, send, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function household() {
  shared ??= build();
  const h = await shared;
  h.plans.clear();
  h.calls.length = 0;
  h.dreamInputs.length = 0;
  return h;
}

test('a shared bot uses only what everyone present may see: never the other person’s private chats or the owner’s unsourced notes', async (t) => {
  const { runtime, plans, calls, send } = await household();
  const chef = runtime.createBot({ name: 'Chef' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(chef.id, B, Date.now());
  const mine = await runtime.createChat(chef.id, 'Mine', null, 'owner'),
    theirs = await runtime.createChat(chef.id, 'Theirs', null, B);
  plans.set('remember owner fact', [
    ['remember', { note: { title: 'owner-allergy', body: 'Owner is allergic to peanuts' } }],
  ]);
  plans.set('remember their fact', [
    [
      'remember',
      { note: { title: 'their-surprise', body: 'Planning a surprise party for the owner' } },
    ],
  ]);
  await send(mine.id, 'remember owner fact', 'owner');
  await send(theirs.id, 'remember their fact', B);
  runtime.knowledge.save(chef.id, { note: { title: 'Unsourced', body: 'Owner bank sort code' } });
  const bodies = (scope: { chatId?: string; account?: string }) =>
    runtime.knowledge
      .search(chef.id, '', { limit: 30, scope })
      .map((n) => n.body)
      .sort();
  assert.deepEqual(bodies({ chatId: mine.id }), [
    'Owner bank sort code',
    'Owner is allergic to peanuts',
  ]);
  assert.deepEqual(bodies({ chatId: theirs.id }), ['Planning a surprise party for the owner']);
  assert.deepEqual(bodies({ account: B }), ['Planning a surprise party for the owner']);
  assert.deepEqual(bodies({ account: 'owner' }), [
    'Owner bank sort code',
    'Owner is allergic to peanuts',
  ]);
  plans.set('what do you know', [['knowledge_search', { query: '' }]]);
  await send(theirs.id, 'what do you know about the owner', B);
  const found = resultText(
    calls.findLast((c) => c.input.includes('what do you know') && c.results.length),
  );
  assert.match(found, /surprise party/);
  assert.doesNotMatch(found, /peanuts|sort code/);
  const prompt = calls.findLast((c) => c.input.includes('what do you know'))!.system;
  assert.match(prompt, /You are Chef/, 'the prompt was captured');
  assert.doesNotMatch(prompt, /peanuts|sort code/);
});

test('bots in someone’s chat can list and message only bots everyone there can see', async (t) => {
  const { runtime, plans, calls, send } = await household();
  const shared = runtime.createBot({ name: 'Shared Helper' }),
    secret = runtime.createBot({ name: 'Owner Secret Project' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(shared.id, B, Date.now());
  const theirs = await runtime.createChat(shared.id, 'Theirs', null, B);
  plans.set('who else is here', [['list_bots', {}]]);
  plans.set('ask the secret bot', [
    ['message_bot', { bot: 'Owner Secret Project', message: 'hello' }],
  ]);
  plans.set('ask it by id', [['message_bot', { bot: secret.id, message: 'hello' }]]);
  await send(theirs.id, 'who else is here', B);
  const listed = resultText(
    calls.findLast((c) => c.input.includes('who else is here') && c.results.length),
  );
  assert.match(listed, /Shared Helper/);
  assert.doesNotMatch(listed, /Owner Secret Project/);
  const roster = calls.findLast((c) => c.input.includes('who else is here'))!.system;
  assert.match(
    roster,
    /Shared Helper/,
    'the prompt was captured and lists the bots this chat may see',
  );
  assert.doesNotMatch(roster, /Owner Secret Project/);
  for (const ask of ['ask the secret bot', 'ask it by id']) {
    await send(theirs.id, ask, B);
    assert.match(
      resultText(calls.findLast((c) => c.input.includes(ask) && c.results.length)),
      /Bot not found/,
    );
  }
  assert.equal(
    runtime.store.chats().filter((c) => c.botId === secret.id).length,
    0,
    'no chat was started with the hidden bot',
  );
  assert.throws(
    () => runtime.createBot({ name: 'owner secret project' }, B),
    /^Error: That name is taken in this workspace\. Choose another name\.$/,
  );
  const made = runtime.createBot({ name: 'Their Bot' }, B);
  assert.equal(runtime.privacy.botOwner(made.id), B);
});

test('a dream reads only chats the same people can see, and nightly dreaming uses the bot owner’s chats', async (t) => {
  const { runtime, send, dreamInputs: inputs } = await household();
  const chef = runtime.createBot({ name: 'Sage' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(chef.id, B, Date.now());
  const theirs = await runtime.desks.ensure(chef.id, B),
    mine = await runtime.desks.ensure(chef.id, 'owner');
  const rule = runtime.constraints.addFromDream(
    chef.id,
    'owner',
    { text: 'Check the shopping list first.' },
    'owner-rule',
  ).constraint;
  assert.equal(runtime.dreamAll.chatFor(chef.id, B), null);
  assert.deepEqual((await runtime.chatSnapshot(theirs.id, B)).constraintProposals, []);
  assert.throws(
    () =>
      runtime.constraints.decide(theirs.id, B, { id: rule.id }, true, {
        human: true,
        person: true,
      }),
    /owner/,
  );
  assert.equal(runtime.constraints.pending(mine.id, 'owner')[0]?.id, rule.id);
  await send(theirs.id, 'Their private fact for dreaming.', B);
  await send(mine.id, 'Owner private fact for dreaming.', 'owner');
  await runtime.dream.wait(runtime.dream.start({ chatId: theirs.id, requestId: 'theirs' }).id);
  await runtime.dream.wait(runtime.dream.start({ chatId: mine.id, requestId: 'mine' }).id);
  const read = inputs.map((input) => JSON.stringify(input));
  assert.equal(read.length, 2);
  assert.match(read[0]!, /Their private fact/);
  assert.doesNotMatch(read[0]!, /Owner private fact/);
  assert.match(read[1]!, /Owner private fact/);
  assert.doesNotMatch(read[1]!, /Their private fact/);
  assert.equal(
    runtime.dream.homeChat(chef.id)!.id,
    mine.id,
    'nightly runs through the owner’s own chat even though B’s came first',
  );
});

test('a shared bot’s face shows each person only their own chats’ activity', async (t) => {
  const { runtime } = await household();
  const chef = runtime.createBot({ name: 'Basil' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(chef.id, B, Date.now());
  const mine = await runtime.createChat(chef.id, 'Mine', null, 'owner');
  const run = runtime.store.beginRun(mine.id, 'r')!;
  runtime.store.finishRun(run.id, 'failed');
  const seen: SeenEvent[] = [];
  const off = runtime.events.subscribe(
    undefined,
    () => true,
    (event) => seen.push(event as SeenEvent),
  );
  t.after(off);
  const ownerView = runtime.live.refresh('owner').get(chef.id),
    theirView = runtime.live.refresh(B).get(chef.id);
  assert.equal(ownerView!.state, 'failed');
  assert.equal(ownerView!.chatId, mine.id);
  assert.equal(theirView!.state, 'idle');
  assert.equal(theirView!.chatId, null);
  runtime.store.finishRun(runtime.store.beginRun(mine.id, 'r2')!.id, 'failed');
  runtime.live.refresh('owner');
  const names = (event: SeenEvent, chatId: string) =>
    event.data.chatId === chatId || event.data.activity?.chatId === chatId;
  const aboutMine = seen.filter((event) => names(event, mine.id));
  assert.ok(aboutMine.length > 0);
  assert.ok(
    aboutMine.every((event) => JSON.stringify(event.audience) === '["owner"]'),
    JSON.stringify(aboutMine.map((e) => [e.type, e.audience])),
  );
  const toB = seen.filter((event) => event.audience?.includes(B));
  const bSees = runtime.privacy.visible(B).chats;
  assert.ok(
    toB.every((event) =>
      [event.data.chatId, event.data.activity?.chatId].every(
        (id) => id === undefined || id === null || bSees.has(id),
      ),
    ),
    JSON.stringify(toB.map((e) => e.data)),
  );
  assert.ok(
    toB
      .filter((event) => event.type === 'bot.activity')
      .every(
        (event) => event.data.activity!.chatId === null && event.data.activity!.state === 'idle',
      ),
  );
});

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const until = async (check: () => unknown) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out');
};
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function listen(url: string, cookie: string, ms: number) {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { cookie }, signal: controller.signal });
  const reader = response.body!.getReader(),
    decoder = new TextDecoder();
  let text = '';
  const done = new Promise((resolve) => setTimeout(resolve, ms));
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        text += decoder.decode(value);
      }
    } catch {}
  })();
  await done;
  controller.abort();
  await pump;
  return text
    .split('\n\n')
    .filter((block) => block.includes('event:'))
    .map((block) => ({
      type: /event: (.*)/.exec(block)?.[1],
      data: ((event) => ({ ...event.resources, ...event.data }))(
        JSON.parse(/data: (.*)/.exec(block)?.[1] ?? '{}'),
      ),
    }));
}

test(
  'over real sessions, account B sees none of A’s private bots or chats: state, events, search, palette, attention and usage',
  { timeout: 30000 },
  async (t) => {
    const { runtime, send, cleanups } = await household();
    const accessPath = join(
      mkdtempSync(join(tmpdir(), 'botroom-privacy-access-')),
      'access.sqlite',
    );
    const access = await createAccess({
      path: accessPath,
      origin,
      secret: 'disposable-test-secret-0123456789abcdef',
      ownerLogin,
    });
    const server = createHttpServer(runtime, { access, publicOrigin: origin });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanups.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await access.close();
      await rm(join(accessPath, '..'), { recursive: true, force: true });
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const request = (
      pathname: string,
      input: object | null,
      cookie = '',
      headers: Record<string, string> = {},
    ) =>
      viaV1(url, pathname, {
        method: input ? 'POST' : 'GET',
        headers: {
          ...(input ? { 'content-type': 'application/json', origin } : {}),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        ...(input ? { body: JSON.stringify(input) } : {}),
      });
    const json = async (...args: Parameters<typeof request>) => (await request(...args)).json();

    const a = cookies(
      await request('/api/access/register', { name: 'Owner', password }, '', {
        'tailscale-user-login': ownerLogin,
      }),
    );
    const secretBot = (
      await json(
        '/api/v1/bots',
        { name: 'Fertility Planner', instructions: 'Private health planning.' },
        a,
      )
    ).data;
    const secretChat = {
      id: (await json('/api/v1/desks', { botId: secretBot.id }, a)).data.chatId,
    };
    runtime.store.db
      .prepare('UPDATE chats SET title=? WHERE id=?')
      .run('IVF clinic shortlist', secretChat.id);
    assert.equal(
      (
        await request(
          '/api/messages',
          {
            chatId: secretChat.id,
            content: 'Compare the three IVF clinics privately.',
            requestId: randomUUID(),
          },
          a,
        )
      ).status,
      202,
    );
    await until(() => !runtime.store.run(secretChat.id));
    const invite = await json('/api/access/invite', { email: 'second@example.test' }, a);
    const b = cookies(
      await request('/api/access/register', {
        invite: new URL(invite.url).hash.slice(8),
        name: 'Second',
        password,
      }),
    );
    const secrets = [
      `"${secretBot.id}"`,
      `"${secretChat.id}"`,
      'Fertility Planner',
      'IVF',
      'clinic',
    ];
    const leaks = (body: unknown) =>
      secrets.filter((secret) => JSON.stringify(body).includes(secret));

    const state = await json('/api/state', null, b);
    assert.deepEqual(
      [state.bots, state.chats, state.activity, state.attention.chats, state.attention.items],
      [[], [], [], [], []],
    );
    assert.deepEqual(leaks(state), []);
    assert.ok(
      (await json('/api/state', null, a)).bots.some(
        (bot: { id: string }) => bot.id === secretBot.id,
      ),
      'A still sees its own',
    );
    for (const id of [secretChat.id, 'no-such-chat']) {
      const response = await request(`/api/state?chat=${id}`, null, b);
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: 'Chat not found.' });
    }
    assert.deepEqual(leaks(await json('/api/v1/usage', null, b)), []);
    assert.deepEqual(
      await json(
        '/api/messages',
        { chatId: secretChat.id, content: 'hi', requestId: randomUUID() },
        b,
      ),
      { error: 'Chat is unavailable to this account.' },
    );
    const concealed = await request('/api/v1/desks', { botId: secretBot.id }, b);
    assert.equal(concealed.status, 404);
    assert.equal((await concealed.json()).error.message, 'Bot not found.');
    assert.equal((await request(`/api/v1/chats/${secretChat.id}/knowledge`, null, b)).status, 404);
    assert.equal(
      (await request(`/api/v1/chats/${secretChat.id}/transcript`, null, b)).status,
      403,
      'another account cannot read A’s transcript',
    );

    const streams = Promise.all([
      listen(`${url}/api/v1/events`, b, 1500),
      listen(`${url}/api/v1/events`, a, 1500),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await request(
      '/api/messages',
      { chatId: secretChat.id, content: 'One more private question.', requestId: randomUUID() },
      a,
    );
    const [theirEvents, ownerEvents] = await streams;
    assert.deepEqual(leaks(theirEvents), [], JSON.stringify(theirEvents));
    assert.ok(
      ownerEvents.some((event) => event.data.chatId === secretChat.id),
      'A is told about its own chat',
    );

    const theirBot = (
      await json('/api/v1/bots', { name: 'Gift Ideas', instructions: 'Birthday gift planning.' }, b)
    ).data;
    const theirChat = { id: (await json('/api/v1/desks', { botId: theirBot.id }, b)).data.chatId };
    const ownerState = await json('/api/state', null, a);
    assert.ok(
      !ownerState.bots.some((bot: { id: string }) => bot.id === theirBot.id) &&
        !ownerState.chats.some((chat: { id: string }) => chat.id === theirChat.id),
    );
    assert.equal((await request(`/api/state?chat=${theirChat.id}`, null, a)).status, 404);
    assert.ok(
      (await json('/api/state', null, b)).chats.some(
        (chat: { id: string }) => chat.id === theirChat.id,
      ),
    );
    await send(
      theirChat.id,
      'Ideas please',
      `account:${(await access.identity(new Headers({ cookie: b })))!.accountId}`,
    );
    assert.deepEqual(
      (await json('/api/state', null, a)).attention.items.filter(
        (item: { chatId?: string }) => item.chatId === theirChat.id,
      ),
      [],
    );
  },
);

test('a shared bot’s artifact list and its default model stay with the owner where they belong', async (t) => {
  const { runtime, plans, calls, send } = await household();
  const chef = runtime.createBot({ name: 'Thyme' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(chef.id, B, Date.now());
  const mine = await runtime.createChat(chef.id, 'Mine', null, 'owner'),
    theirs = await runtime.createChat(chef.id, 'Theirs', null, B);
  const artifact = (chatId: string, name: string) => {
    const job = randomUUID();
    runtime.store.db
      .prepare(
        "INSERT INTO execution_jobs (id,requestKey,botId,chatId,input,requirements,status,reason,deadline,created,updated) VALUES (?,?,?,?,'{}','{}','completed','',?,?,?)",
      )
      .run(job, job, chef.id, chatId, Date.now() + 1, Date.now(), Date.now());
    runtime.store.db
      .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
      .run(randomUUID(), job, name, 1, 'h', Buffer.from('x'), Date.now());
  };
  artifact(mine.id, 'owner-tax-return.pdf');
  artifact(theirs.id, 'their-gift-list.txt');
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const list = async (who: string) =>
    (
      await (
        await viaV1(
          `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          `/api/artifacts?bot=${chef.id}`,
          { headers: { 'x-test-account': who } },
        )
      ).json()
    ).artifacts.map((a: { name: string }) => a.name);
  assert.deepEqual(await list('bk'), ['owner-tax-return.pdf']);
  assert.deepEqual(await list('b-account'), ['their-gift-list.txt']);
  const post = (who: string, path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': who },
      body: JSON.stringify(body),
    });
  const revision = () => runtime.preferences.inspect(chef.id, mine.id).revisions.responsibility;
  assert.equal(
    (
      await post('b-account', '/api/v1/preferences/change', {
        botId: chef.id,
        setting: 'responsibility',
        value: 'Their job now',
        expectedRevision: revision(),
      })
    ).status,
    403,
  );
  const changed = (
    await (
      await post('bk', '/api/v1/preferences/change', {
        botId: chef.id,
        setting: 'responsibility',
        value: 'Weekly meal plans',
        expectedRevision: revision(),
      })
    ).json()
  ).data;
  assert.ok(changed.auditId, JSON.stringify(changed));
  assert.equal(
    (
      await post('b-account', '/api/v1/preferences/undo', {
        botId: chef.id,
        id: changed.auditId,
        expectedRevision: changed.revision,
      })
    ).status,
    403,
  );
  assert.equal(runtime.store.bot(chef.id).instructions, 'Weekly meal plans');
  plans.set('use another model for good', [
    ['set_model', { provider: 'openai', id: 'gpt-4.1', scope: 'bot' }],
  ]);
  await send(theirs.id, 'use another model for good', B);
  assert.match(
    resultText(
      calls.findLast((c) => c.input.includes('use another model for good') && c.results.length),
    ),
    /Only this bot’s owner can change its default model/,
  );
});
