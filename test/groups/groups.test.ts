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
import { createInvalidationFeed } from '../../server/application/events.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { untimed } from '../fixtures/untimed.ts';
import { deskChat } from '../support/conversation-fixture.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { ComputerProvider, ProviderInfo } from '../../server/computers/index.ts';

type State = {
  inputs: string[];
  prompts: string[];
  plans: Map<string, [string, JsonObject][]>;
  says: [(input: string) => boolean, string][];
  gate?: Promise<unknown>;
  release?: (value?: unknown) => void;
};
type Item = { id: string; kind: string; body: string; botId: string };
type Person = { key: string; name: string; you?: boolean };
type Group = { id: string; name: string; people: Person[]; mine: boolean; unread: number };
type Bot = { id: string; name: string; access: { groupOnly: boolean } };
type Chat = { id: string; groupId: string; parentId: string };
type Said = { role: string; content: { text: string }[]; quiet?: boolean };

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function models(state: State) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options) => {
    context = { ...context, messages: untimed(context.messages) };
    const user = context.messages.findLast((x) => x.role === 'user');
    const input =
      typeof user?.content === 'string'
        ? user.content
        : (user?.content ?? []).map((c: { type: string; text?: string }) => c.text ?? '').join('');
    state.inputs.push(input);
    state.prompts?.push(JSON.stringify([context.systemPrompt ?? '', context.messages]));
    const plan = [...state.plans.entries()].find(([key]) => input.includes(key))?.[1];
    const results = context.messages
      .slice(context.messages.lastIndexOf(user!) + 1)
      .filter((x) => x.role === 'toolResult');
    const step = plan?.[results.length];
    const said = state.says?.find(([when]) => when(input))?.[1];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: step
        ? [{ type: 'toolCall', id: randomUUID(), name: step[0], arguments: step[1] }]
        : [
            {
              type: 'text',
              text:
                said ??
                `Reply to: ${
                  input
                    .split('\n')
                    .filter((l) => l.startsWith('['))
                    .at(-1) ?? input.slice(0, 40)
                }`,
            },
          ],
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
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    if (
      /slow/.test(
        input
          .split('\n')
          .filter((l) => l.startsWith('['))
          .at(-1) ?? input,
      ) &&
      !step
    ) {
      options?.signal?.addEventListener(
        'abort',
        () => {
          const aborted: AssistantMessage = { ...message, stopReason: 'aborted', content: [] };
          stream.push({ type: 'error', reason: 'aborted', error: aborted });
          stream.end(aborted);
        },
        { once: true },
      );
      state.gate!.then(finish, () => {});
    } else queueMicrotask(finish);
    return stream;
  };
  return m;
}

let shared: ReturnType<typeof build> | null = null;
async function build(cloudProvider?: ComputerProvider) {
  const state: State = { inputs: [], prompts: [], plans: new Map(), says: [] };
  state.gate = new Promise((resolve) => {
    state.release = resolve;
  });
  const dir = await mkdtemp(join(tmpdir(), 'botroom-groups-'));
  const runtime = await createRuntime(dir, {
    models: models(state),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    ...(cloudProvider && { cloudProvider, cloudConfig: { enabled: true, budgetMinutes: 100 } }),
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-groups-access-')), 'access.sqlite');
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
    state.release!();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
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
  const invite = (await json('/api/access/invite', { email: 'naledi@example.test' }, owner)).body;
  const naledi = cookies(
    await request('/api/access/register', {
      invite: new URL(invite.url).hash.slice(8),
      name: 'Naledi',
      password,
    }),
  );
  const nKey = (await json('/api/state', null, owner)).body.people.find(
    (p: Person) => p.name === 'Naledi',
  ).key;
  const settle = async (predicate: () => unknown, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('never settled');
  };
  return { runtime, state, json, request, owner, naledi, nKey, settle, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function household() {
  shared ??= build();
  const h = await shared;
  h.state.plans.clear();
  h.state.says.length = 0;
  return h;
}

test('a group with the owner, Naledi and the owner’s bot: both see it, the To chip and @ address the bot, and each request runs as its asker', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Chef', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  const created = await h.json(
    '/api/groups',
    {
      name: 'Weekend at Mum’s',
      people: [h.nKey],
      botIds: [chef.id],
      persistent: false,
      actionId: 'g1',
      message: { content: 'plan dinners for four, no pork', addressed: [chef.id] },
    },
    h.owner,
  );
  assert.equal(created.status, 201);
  const groupId = created.body.id;
  assert.equal(
    (
      await h.json(
        '/api/groups',
        {
          name: 'Weekend at Mum’s',
          people: [h.nKey],
          botIds: [chef.id],
          persistent: false,
          actionId: 'g1',
        },
        h.owner,
      )
    ).body.id,
    groupId,
  );
  const transcript = async (cookie: string) =>
    (await h.json(`/api/groups/transcript?group=${groupId}`, null, cookie)).body;
  await h.settle(async () =>
    (await transcript(h.owner)).items.some((item: Item) => item.kind === 'bot'),
  );
  const digest = h.state.inputs.find((input) => input.startsWith('Group "Weekend at Mum’s"'));
  assert.match(digest!, /people: Alex, Naledi/);
  assert.match(
    digest!,
    /\[Alex → you · \w{3} \d{1,2} \w{3} \d{4} \d{2}:\d{2} [^\]]+\] plan dinners for four, no pork/,
  );
  assert.match(digest!, /This request is from Alex\./);
  const hers = (await h.json('/api/state', null, h.naledi)).body;
  assert.deepEqual(
    hers.groups.map((g: Group) => [g.name, g.people.map((p) => p.name)]),
    [['Weekend at Mum’s', ['Alex', 'Naledi']]],
  );
  assert.equal(hers.bots.find((b: Bot) => b.id === chef.id).access.groupOnly, true);
  const hersForApps = (await h.json('/api/v1/state', null, h.naledi)).body.data;
  assert.equal(hersForApps.bots.find((b: Bot) => b.id === chef.id).access.groupOnly, true);
  const ownerForApps = (await h.json('/api/v1/state', null, h.owner)).body.data;
  assert.equal(ownerForApps.bots.find((b: Bot) => b.id === chef.id).access.groupOnly, false);
  assert.equal(
    (await h.json('/api/v1/desks', { botId: chef.id }, h.naledi)).status,
    404,
    'a group-only bot has no conversation of her own',
  );
  assert.deepEqual(
    (await transcript(h.naledi)).items.map((i: Item) => i.kind),
    ['system', 'person', 'bot'],
  );
  const before = h.state.inputs.length;
  await h.json(
    '/api/groups/message',
    { groupId, content: 'Mum lands at 3', requestId: 'p1' },
    h.naledi,
  );
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(h.state.inputs.length, before);
  const sent = await h.json(
    '/api/groups/message',
    { groupId, content: '@Chef swap Thursday for something quick', requestId: 'n1' },
    h.naledi,
  );
  assert.deepEqual(sent.body.addressed, [chef.id]);
  const backing = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(
    async () =>
      (await transcript(h.naledi)).items.filter((i: Item) => i.kind === 'bot').length === 2,
  );
  assert.equal(h.runtime.requesters.root(h.runtime.store.latestRun(backing)!.rootRunId), h.nKey);
  assert.match(
    h.state.inputs.at(-1)!,
    /\[Naledi · [^\]]+\] Mum lands at 3\n\[Naledi → you · [^\]]+\] @Chef swap Thursday/,
  );
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Chef swap Thursday for something quick', requestId: 'n1' },
    h.naledi,
  );
  assert.equal(
    (await transcript(h.owner)).items.filter(
      (i: Item) => i.kind === 'person' && /swap Thursday/.test(i.body),
    ).length,
    1,
  );
  assert.equal((await h.request(`/api/state?chat=${backing}`, null, h.naledi)).status, 200);
  assert.deepEqual(
    (
      await h.json(
        '/api/messages',
        { chatId: backing, content: 'hi', requestId: randomUUID() },
        h.naledi,
      )
    ).body,
    { error: 'Chat is unavailable to this account.' },
  );
  const ownerChat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.owner));
  assert.ok(
    !(await h.json('/api/state', null, h.naledi)).body.chats.some(
      (c: Chat) => c.id === ownerChat.id,
    ),
  );
  assert.equal(
    (await h.json('/api/state', null, h.naledi)).body.chats.find((c: Chat) => c.id === backing)
      .groupId,
    groupId,
  );
});

test('the group status gives the requester the exact run they can stop', async () => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'Harbour', instructions: 'Meal plans.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const chef = created.body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const groupId = (
    await h.json(
      '/api/groups',
      { people: ['owner'], botIds: [chef.id], persistent: false, actionId: 'stop-group' },
      h.naledi,
    )
  ).body.id;
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Harbour slow: plan a month', requestId: 'stop-request' },
    h.naledi,
  );
  const chatId = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(async () => !!h.runtime.store.run(chatId));
  const run = h.runtime.store.run(chatId)!;
  const path = `/api/v1/groups/${groupId}/transcript`;
  const requester = (await h.json(path, null, h.naledi)).body.data.status[0];
  const bystander = (await h.json(path, null, h.owner)).body.data.status[0];
  assert.equal(requester.stopRunId, run.id);
  assert.equal(bystander.forYou, false);
  assert.equal(bystander.stopRunId, undefined);

  const stop = await h.json(
    `/api/v1/runs/${requester.stopRunId}/stop`,
    { operationId: randomUUID() },
    h.naledi,
  );
  assert.equal(stop.status, 200);
  await h.settle(async () => h.runtime.store.latestRun(chatId)?.status === 'cancelled');
  assert.equal((await h.json(path, null, h.naledi)).body.data.status.length, 0);
});

type CloudHooks = {
  db: import('node:sqlite').DatabaseSync;
  liveJobs: () => Array<{ id: string; chatId: string; status: string }>;
  manager: {
    cancel: (root: string) => Promise<void>;
    data: {
      jobs: Record<string, Record<string, unknown>>;
      computers: Array<Record<string, unknown>>;
    };
  };
};
function failNextCloudCancel(
  h: Awaited<ReturnType<typeof household>>,
  chatId: string,
  botId: string,
) {
  const run = h.runtime.store.run(chatId)!;
  const cloud = (h.runtime as unknown as { cloud: CloudHooks }).cloud;
  cloud.db
    .prepare(
      'INSERT INTO cloud_bindings (id,requestKey,chatId,botId,rootId,lease,created) VALUES (?,?,?,?,?,NULL,?)',
    )
    .run(randomUUID(), randomUUID(), chatId, botId, run.rootRunId, Date.now());
  const real = cloud.manager.cancel;
  const calls = { count: 0 };
  cloud.manager.cancel = async (root) => {
    calls.count++;
    if (calls.count === 1) throw new Error('computer manager unavailable');
    return real.call(cloud.manager, root);
  };
  return { run, calls, cloud, restore: () => (cloud.manager.cancel = real) };
}

async function slowGroupRun(h: Awaited<ReturnType<typeof household>>, name: string) {
  const chef = (await h.json('/api/v1/bots', { name, instructions: 'Meal plans.' }, h.owner)).body
    .data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const groupId = (
    await h.json(
      '/api/groups',
      { people: ['owner'], botIds: [chef.id], persistent: false, actionId: randomUUID() },
      h.naledi,
    )
  ).body.id;
  await h.json(
    '/api/groups/message',
    { groupId, content: `@${name} slow: plan a month`, requestId: randomUUID() },
    h.naledi,
  );
  const chatId = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(async () => !!h.runtime.store.run(chatId));
  return { chef, groupId, chatId };
}

test('a Stop that fails after the run is cancelled stays retryable for its requester only', async (t) => {
  const h = await household();
  const { chef, groupId, chatId } = await slowGroupRun(h, 'Keel');
  const failing = failNextCloudCancel(h, chatId, chef.id);
  t.after(failing.restore);
  const transcriptPath = `/api/v1/groups/${groupId}/transcript`;
  const chatRow = async (cookie: string) =>
    (await h.json('/api/state', null, cookie)).body.chats.find(
      (chat: { id: string }) => chat.id === chatId,
    );
  const nativeChatRow = async (cookie: string) =>
    (await h.json('/api/v1/state', null, cookie)).body.data.chats.find(
      (chat: { id: string }) => chat.id === chatId,
    );
  const operationId = randomUUID();
  const stopInput = { operationId, expectedRevision: failing.run.created };
  const eventsBefore = h.runtime.events.lastId;

  const first = await h.json(`/api/v1/runs/${failing.run.id}/stop`, stopInput, h.naledi);
  assert.equal(first.status, 503, JSON.stringify(first.body));
  assert.equal(failing.calls.count, 1, 'the cloud cancel was the step that failed');
  assert.equal(h.runtime.store.latestRun(chatId)?.status, 'cancelled');
  assert.ok(
    h.runtime.events.buffer.some(
      (event) =>
        event.id > eventsBefore &&
        event.type === 'group.updated' &&
        event.data.groupId === groupId &&
        event.audience?.length === 1 &&
        event.audience[0] === h.nKey,
    ),
    'the requester’s open views are told to refetch',
  );

  const requesterRow = await chatRow(h.naledi);
  assert.equal(requesterRow.busy, false);
  assert.equal(requesterRow.lastRunStatus, 'cancelled');
  assert.deepEqual(requesterRow.stopRetry, { runId: failing.run.id, ...stopInput });
  assert.deepEqual((await nativeChatRow(h.naledi)).stopRetry, {
    runId: failing.run.id,
    ...stopInput,
  });
  assert.equal((await nativeChatRow(h.owner)).stopRetry, null);
  const requesterGroup = (await h.json(transcriptPath, null, h.naledi)).body.data;
  assert.deepEqual(requesterGroup.status, []);
  assert.deepEqual(requesterGroup.stopRetry, [
    { botId: chef.id, chatId, runId: failing.run.id, ...stopInput },
  ]);
  assert.equal((await chatRow(h.owner)).stopRetry, null, 'a bystander gets no retry');
  assert.deepEqual((await h.json(transcriptPath, null, h.owner)).body.data.stopRetry, []);
  const borrowed = await h.json(`/api/v1/runs/${failing.run.id}/stop`, stopInput, h.owner);
  assert.equal(borrowed.status, 404, 'a bystander cannot use the requester’s Stop');

  const changed = await h.json(`/api/v1/runs/${failing.run.id}/stop`, { operationId }, h.naledi);
  assert.equal(changed.status, 409, 'the retry must preserve the expected revision');
  const retried = await h.json(`/api/v1/runs/${failing.run.id}/stop`, stopInput, h.naledi);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  assert.equal(failing.calls.count, 2, 'the retry finished the cloud cancel');
  assert.equal((await chatRow(h.naledi)).stopRetry, null);
  assert.equal((await nativeChatRow(h.naledi)).stopRetry, null);
  assert.deepEqual((await h.json(transcriptPath, null, h.naledi)).body.data.stopRetry, []);
});

test('Stop stays retryable until the cloud provider confirms pause', async (t) => {
  const computers = new Map<string, ProviderInfo>();
  const pauses: (string | null)[] = [];
  const provider = fake<ComputerProvider>({
    configured: () => true,
    list: async () => [...computers.values()],
    async create({ labels = {} }) {
      const computer: ProviderInfo = {
        id: randomUUID(),
        state: 'running',
        labels: Object.fromEntries(
          Object.entries(labels).filter(
            (label): label is [string, string] => label[1] !== undefined,
          ),
        ),
      };
      computers.set(computer.id, computer);
      return computer;
    },
    inspect: async (id) => (id && computers.get(id)) || null,
    validate: async () => ({ ready: true }),
    setTimeout: async () => {},
    async pause(id) {
      pauses.push(id);
      if (pauses.length === 1) throw new Error('Provider did not accept pause.');
      const computer = computers.get(id!);
      assert.ok(computer);
      computer.state = 'paused';
    },
  });
  const h = await build(provider);
  t.after(h.close);
  const made = await h.json(
    '/api/v1/bots',
    { name: 'Pause fixture', instructions: 'Help clearly.' },
    h.owner,
  );
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const desk = await h.runtime.desks.ensure(made.body.data.id, 'owner');
  await h.runtime.submit(desk.id, 'slow: check the fixture', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  const { store, cloud } = h.runtime;
  await h.settle(() => store.run(desk.id));
  const run = store.run(desk.id)!;
  const lease = await cloud.acquire({ chatId: desk.id, requestId: randomUUID() });
  assert.equal(lease.status, 'leased', JSON.stringify(lease));
  assert.ok('providerId' in lease && lease.providerId);
  const { providerId } = lease;
  assert.equal(computers.get(providerId)?.state, 'running');
  const stopInput = { operationId: randomUUID(), expectedRevision: run.created };
  const stop = () => h.json(`/api/v1/runs/${run.id}/stop`, stopInput, h.owner);
  const receipt = () =>
    store.db
      .prepare('SELECT status, result FROM application_operation_receipts WHERE operationId=?')
      .get(stopInput.operationId);
  const retryOffer = async () => {
    const snapshot = await h.json(`/api/v1/workspace?chat=${desk.id}`, null, h.owner);
    assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
    return snapshot.body.data.chats.find((chat: { id: string }) => chat.id === desk.id).stopRetry;
  };

  const failed = await stop();
  assert.equal(failed.status, 503, JSON.stringify(failed.body));
  assert.equal(receipt()?.status, 'unknown');
  assert.equal(JSON.parse(String(receipt()?.result)).status, 'unknown');
  assert.equal(store.latestRun(desk.id)?.status, 'cancelled');
  assert.deepEqual(pauses, [providerId]);
  assert.equal(computers.get(providerId)?.state, 'running');
  assert.deepEqual(await retryOffer(), { runId: run.id, ...stopInput });

  const retried = await stop();
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  assert.equal(retried.body.data.status, 'cancellation_requested');
  assert.equal(receipt()?.status, 'succeeded');
  assert.deepEqual(pauses, [providerId, providerId]);
  assert.equal(computers.get(providerId)?.state, 'paused');
  assert.equal(await retryOffer(), null);
});

test('a replacement run takes the unfinished Stop off the screen and the server refuses it', async (t) => {
  const h = await household();
  const { chef, groupId, chatId } = await slowGroupRun(h, 'Rudder');
  const failing = failNextCloudCancel(h, chatId, chef.id);
  t.after(failing.restore);
  const operationId = randomUUID();
  const first = await h.json(`/api/v1/runs/${failing.run.id}/stop`, { operationId }, h.naledi);
  assert.equal(first.status, 503);
  const transcriptPath = `/api/v1/groups/${groupId}/transcript`;
  assert.equal((await h.json(transcriptPath, null, h.naledi)).body.data.stopRetry.length, 1);

  await h.json(
    '/api/groups/message',
    { groupId, content: '@Rudder plan lunch', requestId: randomUUID() },
    h.naledi,
  );
  await h.settle(() => h.runtime.store.latestRun(chatId)?.id !== failing.run.id);
  assert.deepEqual((await h.json(transcriptPath, null, h.naledi)).body.data.stopRetry, []);
  const row = (await h.json('/api/state', null, h.naledi)).body.chats.find(
    (chat: { id: string }) => chat.id === chatId,
  );
  assert.equal(row.stopRetry, null);
  const replay = await h.json(`/api/v1/runs/${failing.run.id}/stop`, { operationId }, h.naledi);
  assert.equal(replay.status, 409);
  assert.equal(failing.calls.count, 1, 'the old Stop never reaches the new run');
});

test('a removed group member cannot retry an unfinished Stop', async (t) => {
  const h = await household();
  const { chef, groupId, chatId } = await slowGroupRun(h, 'Harbor');
  const failing = failNextCloudCancel(h, chatId, chef.id);
  t.after(failing.restore);
  const stopInput = { operationId: randomUUID(), expectedRevision: failing.run.created };
  const first = await h.json(`/api/v1/runs/${failing.run.id}/stop`, stopInput, h.naledi);
  assert.equal(first.status, 503);
  assert.equal(failing.calls.count, 1);

  const left = await h.json('/api/groups/leave', { groupId, actionId: randomUUID() }, h.naledi);
  assert.equal(left.status, 200, JSON.stringify(left.body));

  const retry = await h.json(`/api/v1/runs/${failing.run.id}/stop`, stopInput, h.naledi);
  assert.equal(retry.status, 404, JSON.stringify(retry.body));
  assert.equal(failing.calls.count, 1);
});

test('a Stop retry leaves newer scheduled work in a child chat running', async (t) => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'Schedule Watch', instructions: 'Keep track of tasks.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const botId = created.body.data.id;
  const desk = await h.runtime.desks.ensure(botId, 'owner');
  await h.runtime.submit(desk.id, 'slow: review this plan', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await h.settle(() => !!h.runtime.store.run(desk.id));
  const failing = failNextCloudCancel(h, desk.id, botId);
  t.after(failing.restore);
  const stopPath = `/api/v1/runs/${failing.run.id}/stop`;
  const stopInput = { operationId: randomUUID(), expectedRevision: failing.run.created };
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 503);
  const chatRow = async () =>
    (await h.json('/api/state', null, h.owner)).body.chats.find(
      (chat: { id: string }) => chat.id === desk.id,
    );
  assert.deepEqual((await chatRow()).stopRetry, { runId: failing.run.id, ...stopInput });

  const schedule = h.runtime.automation.create(
    { chatId: desk.id, prompt: 'slow: nightly check', spec: { type: 'interval', minutes: 60 } },
    { reviewed: true, account: 'owner' },
  );
  const started = await h.json(
    `/api/v1/schedules/${schedule.id}/run`,
    { operationId: randomUUID() },
    h.owner,
  );
  assert.equal(started.status, 200);
  const scheduledChat = () =>
    h.runtime.store
      .chats()
      .find((chat) => chat.parentId === desk.id && h.runtime.store.run(chat.id));
  await h.settle(() => !!scheduledChat());
  const taskId = scheduledChat()!.id;
  assert.equal(h.runtime.store.latestRun(desk.id)?.id, failing.run.id);
  assert.equal((await chatRow()).stopRetry, null);
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 409);
  assert.equal(h.runtime.store.run(taskId)?.status, 'running');
  assert.deepEqual(
    h.runtime.store.db.prepare('SELECT status FROM schedule_runs WHERE taskChatId=?').get(taskId)
      ?.status,
    'running',
  );
  assert.equal(failing.calls.count, 1);
  await h.runtime.stop(taskId);
});

test('an old Stop leaves a newer direct computer job and cloud binding alone', async (t) => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'Computer Watch', instructions: 'Keep track of tasks.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const botId = created.body.data.id;
  const desk = await h.runtime.desks.ensure(botId, 'owner');
  await h.runtime.submit(desk.id, 'slow: review this plan', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await h.settle(() => !!h.runtime.store.run(desk.id));
  const failing = failNextCloudCancel(h, desk.id, botId);
  t.after(failing.restore);
  const stopPath = `/api/v1/runs/${failing.run.id}/stop`;
  const stopInput = { operationId: randomUUID() };
  const retry = async () =>
    (await h.json('/api/v1/state', null, h.owner)).body.data.chats.find(
      (chat: { id: string }) => chat.id === desk.id,
    ).stopRetry;
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 503);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  const submitted = await h.json(
    `/api/v1/chats/${desk.id}/jobs`,
    {
      requestId: randomUUID(),
      job: { kind: 'command', workspaceId: 'scratch', command: 'status', args: [] },
    },
    h.owner,
  );
  assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
  const jobId = submitted.body.data.id;
  assert.ok(h.runtime.execution.activeJobs(desk.id).some((job) => job.id === jobId));
  assert.equal(await retry(), null);
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 409);
  assert.ok(h.runtime.execution.activeJobs(desk.id).some((job) => job.id === jobId));
  h.runtime.execution.cancel(jobId);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  const { cloud } = failing;
  const root = randomUUID();
  cloud.db
    .prepare(
      'INSERT INTO cloud_bindings (id,requestKey,chatId,botId,rootId,lease,created,owner) VALUES (?,?,?,?,?,NULL,?,1)',
    )
    .run(root, randomUUID(), desk.id, botId, root, Date.now());
  assert.equal(await retry(), null);
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 409);
  assert.equal(
    cloud.db.prepare('SELECT 1 FROM cloud_cancelled_roots WHERE rootId=?').get(root),
    undefined,
  );
  assert.equal(failing.calls.count, 1);

  cloud.manager.data.jobs[root] = {
    id: root,
    rootId: root,
    botId,
    createdAt: Date.now(),
    status: 'completed',
    deadline: Date.now() + 60_000,
  };
  cloud.manager.data.computers.push({
    id: `comp-${root}`,
    role: 'primary',
    state: 'pausing',
    providerId: `prov-${root}`,
    createOperation: undefined,
    generation: 1,
    dirty: false,
    lease: null,
    hardDeadline: Date.now() + 60_000,
    botId,
    rootId: root,
    jobId: root,
  });
  assert.equal(await retry(), null, 'an unconfirmed pause still keeps the earlier Stop blocked');
  assert.equal(
    cloud.liveJobs().some((job) => job.id === root),
    true,
    'liveJobs keeps the completed job until pause is confirmed',
  );
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 409);

  cloud.manager.data.computers[cloud.manager.data.computers.length - 1]!.state = 'paused';
  assert.equal(
    cloud.liveJobs().some((job) => job.id === root),
    false,
    'liveJobs drops the job once pause is confirmed so live listeners refresh',
  );
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });
  const finished = await h.json(stopPath, stopInput, h.owner);
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  assert.equal(cloud.manager.data.jobs[root]!.status, 'completed');
  assert.equal(failing.calls.count, 3);
});

test('a failed or unacquired cloud binding leaves no orphan row and keeps Stop retryable', async (t) => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'OrphanGuard', instructions: 'Check files.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const botId = created.body.data.id;
  const desk = await h.runtime.desks.ensure(botId, 'owner');
  await h.runtime.submit(desk.id, 'slow: inspect workspace', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await h.settle(() => !!h.runtime.store.run(desk.id));
  const failing = failNextCloudCancel(h, desk.id, botId);
  t.after(failing.restore);
  const stopPath = `/api/v1/runs/${failing.run.id}/stop`;
  const stopInput = { operationId: randomUUID() };
  const retry = async () =>
    (await h.json('/api/v1/state', null, h.owner)).body.data.chats.find(
      (chat: { id: string }) => chat.id === desk.id,
    ).stopRetry;
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 503);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  const cloud = h.runtime.cloud;
  const realAcquire = cloud.manager.acquire;
  const realEnabled = Object.getOwnPropertyDescriptor(cloud.manager, 'enabled');
  const realRequireHosts = cloud.requireHosts;
  t.after(() => {
    cloud.manager.acquire = realAcquire;
    cloud.requireHosts = realRequireHosts;
    if (realEnabled) Object.defineProperty(cloud.manager, 'enabled', realEnabled);
    else delete (cloud.manager as { enabled?: boolean }).enabled;
  });
  Object.defineProperty(cloud.manager, 'enabled', { value: true, configurable: true });
  cloud.requireHosts = () => {};
  const countBindings = () =>
    (
      cloud.db.prepare('SELECT COUNT(*) AS n FROM cloud_bindings WHERE chatId=?').get(desk.id) as {
        n: number;
      }
    ).n;
  const beforeCount = countBindings();

  cloud.manager.acquire = async () => {
    throw new Error('manager unavailable before job creation');
  };
  await assert.rejects(
    cloud.acquire({ chatId: desk.id, requestId: 'throw-before-job', owner: true }),
    /manager unavailable before job creation/,
  );
  assert.equal(countBindings(), beforeCount);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  cloud.manager.acquire = async (jobId) => ({
    status: 'waiting_resource',
    jobId,
    reason: 'Computer files are still being cleared.',
  });
  const waited = await cloud.acquire({
    chatId: desk.id,
    requestId: 'wait-before-job',
    owner: true,
  });
  assert.equal(waited.status, 'waiting_resource');
  assert.equal(countBindings(), beforeCount);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  const finished = await h.json(stopPath, stopInput, h.owner);
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
});

test('bot jobs and bot cloud bindings from an uncancelled run do not block Stop retry', async (t) => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'BotWorkWatch', instructions: 'Check workspaces.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const botId = created.body.data.id;
  const desk = await h.runtime.desks.ensure(botId, 'owner');
  await h.runtime.submit(desk.id, 'slow: inspect workspace', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await h.settle(() => !!h.runtime.store.run(desk.id));
  const failing = failNextCloudCancel(h, desk.id, botId);
  t.after(failing.restore);
  const stopPath = `/api/v1/runs/${failing.run.id}/stop`;
  const stopInput = { operationId: randomUUID() };
  const retry = async () =>
    (await h.json('/api/v1/state', null, h.owner)).body.data.chats.find(
      (chat: { id: string }) => chat.id === desk.id,
    ).stopRetry;
  assert.equal((await h.json(stopPath, stopInput, h.owner)).status, 503);
  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });

  const botJob = h.runtime.execution.submit(
    { kind: 'command', workspaceId: 'scratch', command: 'status', args: [] },
    { chatId: desk.id, botId, requestId: randomUUID(), account: 'owner' },
  );
  assert.ok(h.runtime.execution.activeJobs(desk.id).some((job) => job.id === botJob.id));

  const botRoot = randomUUID();
  failing.cloud.db
    .prepare(
      'INSERT INTO cloud_bindings (id,requestKey,chatId,botId,rootId,lease,created,owner) VALUES (?,?,?,?,?,NULL,?,0)',
    )
    .run(botRoot, randomUUID(), desk.id, botId, botRoot, Date.now());

  assert.deepEqual(await retry(), { runId: failing.run.id, ...stopInput });
  const finished = await h.json(stopPath, stopInput, h.owner);
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  assert.equal(
    h.runtime.execution.activeJobs(desk.id).some((job) => job.id === botJob.id),
    false,
  );
  assert.ok(
    failing.cloud.db.prepare('SELECT 1 FROM cloud_cancelled_roots WHERE rootId=?').get(botRoot),
  );
});

test('a completed group run with a pending card offers Review without Stop', async () => {
  const h = await household();
  const created = await h.json(
    '/api/v1/bots',
    { name: 'Menu Review', instructions: 'Meal plans.' },
    h.owner,
  );
  assert.equal(created.status, 201);
  const chef = created.body.data;
  const groupId = (
    await h.json(
      '/api/groups',
      { people: [h.nKey], botIds: [chef.id], persistent: false, actionId: 'review-group' },
      h.owner,
    )
  ).body.id;
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Menu Review plan a meal', requestId: 'review-request' },
    h.owner,
  );
  const chatId = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(() => h.runtime.store.latestRun(chatId)?.status === 'completed');
  const proposal = h.runtime.automation.propose({
    chatId,
    prompt: 'Plan a meal',
    spec: { type: 'interval', minutes: 60 },
  });

  const response = await h.json(`/api/v1/groups/${groupId}/transcript`, null, h.owner);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data.status, [
    {
      botId: chef.id,
      chatId,
      askerName: 'Alex',
      forYou: true,
      state: 'waiting',
      target: `schedule-${proposal.id}`,
    },
  ]);
});

test('a busy bot queues the next request, each keeping its asker; leaving stops your run and your queue, and the group goes dark for you', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Galley', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const groupId = (
    await h.json(
      '/api/groups',
      { people: ['owner'], botIds: [chef.id], persistent: false, actionId: 'g2' },
      h.naledi,
    )
  ).body.id;
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Galley slow: plan a month', requestId: 'a' },
    h.naledi,
  );
  await h.settle(
    async () => !!h.runtime.store.run(h.runtime.groups.backingChat(groupId, chef.id) ?? ''),
  );
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Galley and a shopping list', requestId: 'b' },
    h.owner,
  );
  const backing = h.runtime.groups.backingChat(groupId, chef.id)!;
  const status = (await h.json(`/api/groups/transcript?group=${groupId}`, null, h.owner)).body;
  assert.deepEqual(status.queued, [{ botId: chef.id, askerName: 'Alex' }]);
  assert.equal(status.status[0].askerName, 'Naledi');
  assert.equal(
    (await h.json('/api/groups/leave', { groupId, actionId: 'leave' }, h.naledi)).status,
    200,
  );
  await h.settle(
    async () =>
      h.runtime.store.latestRun(backing)?.status === 'completed' &&
      h.runtime.requesters.root(h.runtime.store.latestRun(backing)!.rootRunId) === 'owner',
  );
  assert.ok(
    h.runtime.store.db
      .prepare("SELECT 1 FROM runs WHERE chatId=? AND status='cancelled'")
      .get(backing),
    'her run was cancelled',
  );
  assert.equal(
    (await h.request(`/api/groups/transcript?group=${groupId}`, null, h.naledi)).status,
    404,
  );
  assert.equal((await h.request(`/api/state?chat=${backing}`, null, h.naledi)).status, 404);
  assert.equal(
    (await h.json('/api/state', null, h.naledi)).body.groups.some((g: Group) => g.id === groupId),
    false,
  );
  assert.equal(
    (await h.json('/api/state', null, h.owner)).body.groups.find((g: Group) => g.id === groupId)
      .mine,
    true,
  );
});

test('only the bot’s owner adds a private bot; a group memory is usable by its members and not after one leaves', async (t) => {
  const h = await household();
  const secret = (
    await h.json('/api/v1/bots', { name: 'Owner Secret', instructions: 'x' }, h.owner)
  ).body.data;
  const chef = (
    await h.json('/api/v1/bots', { name: 'Pantry', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  assert.deepEqual(
    (
      await h.json(
        '/api/groups',
        { people: ['owner'], botIds: [secret.id], persistent: false, actionId: 'g3' },
        h.naledi,
      )
    ).body,
    { error: 'Bot not found.' },
  );
  const groupId = (
    await h.json(
      '/api/groups',
      { people: [h.nKey], botIds: [chef.id], persistent: false, actionId: 'g4' },
      h.owner,
    )
  ).body.id;
  h.state.plans.set('remember the allergy', [
    ['remember', { note: { title: 'allergy', body: 'Mum is allergic to shellfish' } }],
  ]);
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Pantry remember the allergy', requestId: 'm' },
    h.naledi,
  );
  await h.settle(async () =>
    h.runtime.knowledge.records().some((n) => n.body === 'Mum is allergic to shellfish'),
  );
  const hersAlone = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.naledi));
  const his = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.owner));
  const usable = (chatId: string) =>
    h.runtime.knowledge
      .search(chef.id, '', { scope: { chatId } })
      .some((n) => n.body === 'Mum is allergic to shellfish');
  assert.equal(usable(hersAlone.id), true);
  assert.equal(usable(his.id), true);
  await h.json('/api/groups/leave', { groupId, actionId: 'bye' }, h.naledi);
  assert.equal(
    usable(hersAlone.id),
    false,
    'current membership: she no longer sees the group, so its notes leave her chats',
  );
  assert.equal(usable(his.id), true);
});

test('group events reach members only, and stop reaching someone who left', async (t) => {
  const h = await household();
  const chef = (await h.json('/api/v1/bots', { name: 'Larder', instructions: 'x' }, h.owner)).body
    .data;
  const groupId = (
    await h.json(
      '/api/groups',
      { people: [h.nKey], botIds: [chef.id], persistent: false, actionId: 'g5' },
      h.owner,
    )
  ).body.id;
  const everything = () => true;
  const feed = createInvalidationFeed(h.runtime.events, {
    chat: everything,
    bot: everything,
    group: everything,
  });
  const told = new Set<string>();
  for (const account of ['owner', h.nKey])
    t.after(
      feed.subscribe(
        fake<Parameters<typeof feed.subscribe>[0]>({ account, accountId: account }),
        null,
        (event) => {
          if (event.type === 'group.updated' && event.resources.groupId === groupId)
            told.add(account);
        },
      ),
    );
  await h.json('/api/groups/message', { groupId, content: 'hello', requestId: 'e1' }, h.owner);
  assert.deepEqual([...told].sort(), ['owner', h.nKey].sort());
  await h.json(
    '/api/groups/members',
    { groupId, person: h.nKey, add: false, actionId: 'rm' },
    h.owner,
  );
  told.clear();
  await h.json('/api/groups/message', { groupId, content: 'still here', requestId: 'e2' }, h.owner);
  assert.deepEqual([...told], ['owner']);
  assert.equal(
    (
      await h.json(
        '/api/groups/members',
        { groupId, person: 'owner', add: false, actionId: 'nope' },
        h.naledi,
      )
    ).status,
    404,
    'a non-member can’t touch it',
  );
});

test('T-1: a group bot that asks the owner’s private bot leaves neither the bot nor its child chat visible to another member', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Steward', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  const helper = (
    await h.json('/api/v1/bots', { name: 'Checker', instructions: 'Private checks.' }, h.owner)
  ).body.data;
  h.state.plans.set('Ask Checker', [
    ['message_bot', { bot: 'Checker', message: 'Check the numbers.' }],
  ]);
  const created = await h.json(
    '/api/groups',
    {
      name: 'Budget',
      people: [h.nKey],
      botIds: [chef.id],
      persistent: false,
      actionId: 'g-t1',
      message: { content: 'Ask Checker to check the numbers.', addressed: [chef.id] },
    },
    h.owner,
  );
  assert.equal(created.status, 201);
  const groupId = created.body.id;
  const backing = () => h.runtime.groups.backingChat(groupId, chef.id);
  await h.settle(async () => {
    const c = backing();
    return !!c && h.runtime.store.latestRun(c)?.status === 'completed';
  });
  const refusal = (await h.runtime.monitor(backing()!)).entries
    .flatMap((e) => e.model ?? [])
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .find((c) => c.type === 'text' && /Bot not found/.test(c.text!));
  assert.ok(refusal, 'message_bot to the owner’s private bot is refused inside the group');
  assert.deepEqual(
    h.runtime.store.chats().filter((c) => c.parentId === backing()),
    [],
  );
  const child = await h.runtime.createChat(helper.id, 'From Steward: check', backing(), 'owner');

  const mine = (await h.json(`/api/state?chat=${backing()}`, null, h.owner)).body;
  assert.ok(
    mine.bots.some((b: Bot) => b.id === helper.id) &&
      mine.chats.some((c: Chat) => c.id === child.id),
  );
  const theirs = await h.json(`/api/state?chat=${backing()}`, null, h.naledi);
  assert.equal(theirs.status, 200);
  assert.ok(
    theirs.body.chats.some((c: Chat) => c.id === backing()),
    'the group’s bot chat is visible to members',
  );
  assert.ok(!theirs.body.bots.some((b: Bot) => b.id === helper.id || b.name === 'Checker'));
  assert.ok(!theirs.body.chats.some((c: Chat) => c.id === child.id || c.parentId === backing()));
  assert.ok(
    !JSON.stringify(theirs.body).includes(helper.id) &&
      !JSON.stringify(theirs.body).includes(child.id),
    'no trace of Checker or its chat in the snapshot',
  );
  const direct = await h.json(`/api/state?chat=${child.id}`, null, h.naledi);
  assert.deepEqual([direct.status, direct.body.error], [404, 'Chat not found.']);
  assert.equal(
    (
      await h.json(
        '/api/messages',
        { chatId: child.id, content: 'hi', requestId: randomUUID() },
        h.naledi,
      )
    ).status,
    403,
  );

  const childTranscript = await h.json(`/api/v1/chats/${child.id}/transcript`, null, h.naledi);
  assert.deepEqual(
    [childTranscript.status, childTranscript.body.error.code],
    [403, 'operation_denied'],
  );
  const parentTranscript = await h.json(`/api/v1/chats/${backing()}/transcript`, null, h.naledi);
  assert.equal(parentTranscript.status, 200);
  assert.ok(
    !JSON.stringify(parentTranscript.body).includes(helper.id) &&
      !JSON.stringify(parentTranscript.body).includes(child.id),
  );
  const groupTranscript = await h.json(`/api/groups/transcript?group=${groupId}`, null, h.naledi);
  assert.ok(
    !JSON.stringify(groupTranscript.body).includes(child.id) &&
      !JSON.stringify(groupTranscript.body).includes(helper.id),
  );

  const ctx = (await h.json('/api/v1/settings/connection', null, h.naledi)).body.data.context;
  const voice = await h.json(`/api/v1/voice/speak?chat=${child.id}`, { text: 'hi' }, h.naledi, {
    'x-botroom-context': ctx,
  });
  assert.equal(voice.status, 404, 'a hidden child chat looks absent');
  const deletion = await h.json(
    `/api/v1/chats/${child.id}/attachments/${randomUUID()}/delete`,
    {},
    h.naledi,
  );
  assert.equal(deletion.status, 403, 'a hidden child chat takes no file operation');
  assert.ok(
    !h.runtime.privacy.chatAudience(child.id).has(h.nKey),
    'its live events reach the owner only',
  );
  assert.equal(h.runtime.privacy.canSeeBot(h.nKey, helper.id), false);
});

test('group quoted turns can regenerate without granting recent history', async () => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Retry Quote Chef', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  const groupId = h.runtime.groupRunner.create(
    fake<Parameters<typeof h.runtime.groupRunner.create>[0]>({
      account: 'owner',
      people: [h.nKey],
      botIds: [chef.id],
      persistent: true,
      actionId: randomUUID(),
    }),
  ).id;
  const source = h.runtime.groups.addMessage({
    groupId,
    author: h.nKey,
    body: 'Use https://quoted-group.example.com/private.',
    addressed: [],
    requestId: randomUUID(),
  }).message;
  const response = await h.json(
    `/api/v1/groups/${groupId}/messages`,
    {
      operationId: randomUUID(),
      content: 'Compare with https://person-given.example.net/reference.',
      addressed: [chef.id],
      replyTo: { entryId: `m${source.id}`, messageIndex: 0 },
    },
    h.owner,
  );
  assert.equal(response.status, 202, JSON.stringify(response.body));
  const backing = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(async () => h.runtime.store.latestRun(backing)?.status === 'completed');
  for (const [content, expectedHost] of [
    [null, 'person-given.example.net'],
    ['Use https://edited-given.example.org/new.', 'edited-given.example.org'],
    [null, 'edited-given.example.org'],
  ]) {
    const before = h.runtime.store.latestRun(backing)!.id;
    const actionId = randomUUID();
    const result = await h.runtime.retryTurn(backing, {
      account: 'owner',
      actionId,
      regenerate: true,
      content,
    });
    await h.settle(
      async () =>
        h.runtime.store.latestRun(backing)?.id !== before &&
        h.runtime.store.latestRun(backing)?.status === 'completed',
    );
    const run = h.runtime.store.latestRun(backing)!;
    const hosts = h.runtime.policy.given.hosts(run.rootRunId);
    assert.equal(hosts.includes('quoted-group.example.com'), false);
    assert.deepEqual(hosts, [expectedHost]);
    const { authorName, ...quote } = h.runtime.groups.quoteOf(response.body.data.id)!;
    assert.deepEqual(h.runtime.messageReplies.read(backing, run.requestId), quote);
    assert.equal(
      (
        await h.runtime.retryTurn(backing, {
          account: 'owner',
          actionId,
          regenerate: true,
          content,
        })
      ).id,
      result.id,
    );
  }
  const before = h.runtime.store.latestRun(backing)!.id;
  h.runtime.groups.removeMember(groupId, 'owner');
  await assert.rejects(
    h.runtime.retryTurn(backing, { account: 'owner', actionId: randomUUID(), regenerate: true }),
    /no longer available/,
  );
  assert.equal(h.runtime.store.latestRun(backing)!.id, before);
});

test('group Reply carries a quoted message from beyond the window to the bot, and its host stays outside the owner’s words', async () => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Quote Chef', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  const groupId = h.runtime.groupRunner.create(
    fake<Parameters<typeof h.runtime.groupRunner.create>[0]>({
      account: 'owner',
      people: [h.nKey],
      botIds: [chef.id],
      persistent: true,
      actionId: randomUUID(),
    }),
  ).id;
  const source = h.runtime.groups.addMessage({
    groupId,
    author: h.nKey,
    body: 'Use https://quoted-group.example.com/private for lunch.',
    addressed: [],
    requestId: randomUUID(),
  }).message;
  for (let i = 0; i < 50; i++)
    h.runtime.groups.addMessage({
      groupId,
      author: h.nKey,
      body: `Filler ${i}`,
      addressed: [],
      requestId: randomUUID(),
    });
  const replyTo = { entryId: `m${source.id}`, messageIndex: 0 };
  const response = await h.json(
    `/api/v1/groups/${groupId}/messages`,
    {
      operationId: randomUUID(),
      content: 'Compare this suggestion with https://person-given.example.net/reference.',
      addressed: [chef.id],
      replyTo,
    },
    h.owner,
  );
  assert.equal(response.status, 202, JSON.stringify(response.body));
  const backing = h.runtime.groups.backingChat(groupId, chef.id)!;
  await h.settle(async () => h.runtime.store.latestRun(backing)?.status === 'completed');
  const run = h.runtime.store.latestRun(backing)!;
  assert.equal(
    h.runtime.groups.quoteOf(response.body.data.id)!.text,
    'Use https://quoted-group.example.com/private for lunch.',
  );
  const labels = h.runtime.store.requestLabels(run.rootRunId);
  assert.deepEqual([labels!.integrity, labels!.confidentiality], ['untrusted', 'private']);
  assert.ok(h.runtime.policy.given.hosts(run.rootRunId).includes('person-given.example.net'));
  assert.equal(
    h.runtime.policy.given
      .hosts(run.rootRunId)
      .some((host) => host.includes('quoted-group.example.com')),
    false,
  );
  assert.equal(
    (
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM run_given_addresses WHERE rootRunId=? AND value=? AND origin='owner'",
        )
        .get(run.rootRunId, 'https://quoted-group.example.com/private') as { n: number }
    ).n,
    0,
  );
  assert.ok(
    h.state.inputs.some((input) => input.includes('quoted-group.example.com/private')),
    'the quote reached the model',
  );
  const native = (await h.runtime.transcript(backing)).entries.find(
    (entry) => entry.kind === 'botroom.input',
  );
  const typed = native!
    .model!.map((message) =>
      typeof message.content === 'string'
        ? message.content
        : message.content!.map((part) => part.text ?? '').join(''),
    )
    .join('\n');
  assert.equal(
    typed.includes('quoted-group.example.com'),
    false,
    'only recent group history remains in the digest',
  );
  const forged = await h.runtime
    .submit(backing, 'Other words.', 'group-999999999', null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
      reply: h.runtime.groups.quoteOf(response.body.data.id),
    })
    .then(
      () => null,
      (error) => error,
    );
  assert.match(forged?.message ?? '', /no longer available/);
});

test('rung 8: a group run’s prompt carries none of the owner’s private memory, which their own conversation with the same bot does', async (t) => {
  const h = await household();
  const ownerKey = (await h.json('/api/state', null, h.owner)).body.people.find(
    (p: Person) => p.you,
  ).key;
  const chef = (
    await h.json('/api/v1/bots', { name: 'Larderkeeper', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  assert.equal(
    (
      await h.json(
        '/api/v1/about-you/entries',
        { text: 'Allergic to sesame ZXQ-PRIVATE-FACT', category: 'health' },
        h.owner,
      )
    ).status,
    201,
  );
  h.state.plans.set('remember: never pork', [
    ['remember_constraint', { text: 'Never cook pork ZXQ-PRIVATE-RULE.' }],
  ]);
  const desk = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.owner));
  await h.json(
    '/api/messages',
    { chatId: desk.id, content: 'remember: never pork, it is a rule', requestId: randomUUID() },
    h.owner,
  );
  await h.settle(async () => h.runtime.store.latestRun(desk.id)?.status === 'completed');
  await h.json(
    '/api/messages',
    { chatId: desk.id, content: 'what is for dinner', requestId: randomUUID() },
    h.owner,
  );
  await h.settle(async () => h.runtime.store.latestRun(desk.id)?.status === 'completed');
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT status FROM constraints WHERE text LIKE '%ZXQ-PRIVATE-RULE%'")
      .get()?.status,
    'active',
  );
  const own = h.state.prompts.filter((prompt) => prompt.includes('ZXQ-PRIVATE-FACT'));
  assert.ok(own.length > 0, 'the probe works: the owner’s own conversation carries About you');
  assert.ok(
    h.state.prompts.some((prompt) => prompt.includes('ZXQ-PRIVATE-RULE')),
    'and the rule',
  );
  const from = h.state.prompts.length;
  const created = await h.json(
    '/api/groups',
    {
      name: 'Supper club',
      people: [h.nKey],
      botIds: [chef.id],
      persistent: false,
      actionId: randomUUID(),
      message: { content: 'plan supper for six', addressed: [chef.id] },
    },
    h.owner,
  );
  const groupId = created.body.id;
  await h.settle(async () =>
    (await h.json(`/api/groups/transcript?group=${groupId}`, null, h.owner)).body.items.some(
      (item: Item) => item.kind === 'bot',
    ),
  );
  await h.json(
    '/api/groups/message',
    { groupId, content: '@Larderkeeper and a dessert', requestId: randomUUID() },
    h.naledi,
  );
  await h.settle(
    async () =>
      (await h.json(`/api/groups/transcript?group=${groupId}`, null, h.owner)).body.items.filter(
        (item: Item) => item.kind === 'bot',
      ).length === 2,
  );
  const group = h.state.prompts.slice(from);
  assert.ok(group.length >= 2, 'both group requests reached the model');
  for (const prompt of group) {
    assert.ok(
      !prompt.includes('ZXQ-PRIVATE-FACT'),
      'About you never loads in a group, whoever asks',
    );
    assert.ok(!prompt.includes('ZXQ-PRIVATE-RULE'), 'nor the owner’s private rules');
  }
  void ownerKey;
});
