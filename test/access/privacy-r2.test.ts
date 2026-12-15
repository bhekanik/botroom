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

import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type Call = { input: string; results: ToolResultMessage[] };
type State = {
  calls: Call[];
  plans: Map<string, ScriptedCall[]>;
  gate?: Promise<unknown>;
  release?: (value?: unknown) => void;
};

const origin = 'http://localhost:4310';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const KEY = 'disposable-test-secret-0123456789abcdef';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

function scripted(state: State) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    state.calls.push({ input, results });
    const plan = [...state.plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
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
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    };
    if (!step && /slow/.test(input)) {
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
async function build() {
  const state: State = { calls: [], plans: new Map() };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-r2-'));
  const runtime = await createRuntime(dir, {
    models: scripted(state),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: KEY,
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-r2-access-')), 'access.sqlite');
  const access = await createAccess({ path: accessPath, origin, secret: KEY, ownerLogin });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    state.release?.();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (
    pathname: string,
    input?: unknown,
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
    (p: { name: string }) => p.name === 'Naledi',
  ).key;
  const settle = async (predicate: () => unknown, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('never settled');
  };
  const idle = (chatId: string) => settle(() => !runtime.store.run(chatId));
  const aid = () => `act-${randomUUID()}`;
  const fire = async (schedule: { id: string }) => {
    const count = () =>
      runtime.store.db
        .prepare(
          'SELECT COUNT(*) AS n FROM runs r JOIN schedule_runs s ON s.taskChatId=r.chatId AND s.requestId=r.requestId WHERE s.scheduleId=?',
        )
        .get(schedule.id)!.n as number;
    const before = count();
    runtime.store.db
      .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
      .run(Date.now() - 1000, schedule.id);
    await runtime.automation.tick();
    for (const { taskChatId } of runtime.store.db
      .prepare('SELECT taskChatId FROM schedule_runs WHERE scheduleId=?')
      .all(schedule.id) as { taskChatId: string }[])
      await idle(taskChatId);
    return count() - before;
  };
  return { runtime, state, json, owner, naledi, nKey, settle, idle, aid, fire, close };
}
after(async () => {
  if (shared) await (await shared).close();
});

async function household() {
  shared ??= build();
  const h = await shared;
  h.state.release?.();
  h.state.plans.clear();
  h.state.calls.length = 0;
  h.state.gate = new Promise((resolve) => {
    h.state.release = resolve;
  });
  return h;
}

const every = { type: 'interval', minutes: 60 };

test('SEC-6: in a chat the bot owner doesn’t own, app_status shows only what everyone there can see', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Chef', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: h.nKey, shared: true, operationId: randomUUID() },
        h.owner,
      )
    ).status,
    200,
  );
  const ownerChat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.owner));
  const schedule = (
    await h.json(
      `/api/v1/chats/${ownerChat.id}/schedules`,
      {
        prompt: 'Chef: remind me to book the IVF clinic consult, private',
        spec: every,
        confirmed: true,
        requestId: h.aid(),
      },
      h.owner,
    )
  ).body.data.schedule;
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/rename`,
        { name: 'Cook', expectedRevision: h.runtime.preferences.revision(`name:${chef.id}`) },
        h.owner,
      )
    ).status,
    200,
  );
  const mentions = (await h.json(`/api/v1/bots/${chef.id}/mentions?name=Chef`, null, h.owner)).body
    .data.mentions;
  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/mentions/apply`,
        {
          formerName: 'Chef',
          items: mentions
            .filter((m: { kind: string }) => m.kind === 'schedule')
            .map((m: { kind: string; id: string; before: string }) => ({
              kind: m.kind,
              id: m.id,
              before: m.before,
            })),
        },
        h.owner,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await h.json(
        '/api/v1/policy/rules',
        {
          rule: {
            scope: 'bot',
            botId: chef.id,
            action: 'file_write',
            decision: 'deny',
            workspaceId: 'scratch',
            pathPrefix: 'private-ivf',
          },
          expectedRevision: h.runtime.policy.revision,
        },
        h.owner,
      )
    ).status,
    200,
  );
  const naledisChat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.naledi));
  assert.equal(
    (await h.json(`/api/state?chat=${naledisChat.id}`, null, h.naledi)).body.dream,
    null,
  );
  assert.equal(
    typeof (await h.json(`/api/state?chat=${ownerChat.id}`, null, h.owner)).body.dream.settings,
    'object',
  );

  h.state.plans.set('what is set up', [['app_status', {}]]);
  const modelResult = (since: number, tool: string) => {
    const message = h.state.calls
      .slice(since)
      .flatMap((call) => call.results)
      .findLast((result) => result.toolName === tool);
    assert.ok(message, `the model received ${tool}`);
    assert.notEqual(message.isError, true);
    return message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('')
      .replace(/^<tool_result[^>]*>\n/, '')
      .replace(/\n<\/tool_result>[\s\S]*$/, '');
  };
  const ask = async (chatId: string, cookie: string) => {
    const firstCall = h.state.calls.length;
    assert.equal(
      (
        await h.json(
          '/api/messages',
          { chatId, content: 'what is set up for you?', requestId: randomUUID() },
          cookie,
        )
      ).status,
      202,
    );
    await h.idle(chatId);
    const results = (await h.runtime.transcript(chatId)).entries
      .flatMap((entry) => entry.model ?? [])
      .filter((message) => message.role === 'toolResult' && message.toolName === 'app_status');
    const content = results.at(-1)?.content;
    const status = Array.isArray(content)
      ? content.map((part: { text?: string }) => part.text ?? '').join('')
      : String(content ?? '');
    const parsed = JSON.parse(status.slice(status.indexOf('{'), status.lastIndexOf('}') + 1));
    let modelStatus = modelResult(firstCall, 'app_status');
    const stub = /\n\[Long result:[^\n]* result_read (\{[^\n]*\})\.\]$/.exec(modelStatus);
    if (stub) {
      const read = JSON.parse(stub[1]!) as { handle: string; offset: number };
      modelStatus = modelStatus.slice(0, stub.index);
      let offset: number | null = read.offset;
      while (offset !== null) {
        const input: string = `read status page ${read.handle}:${offset}`;
        h.state.plans.set(input, [['result_read', { handle: read.handle, offset }]]);
        const from = h.state.calls.length;
        assert.equal(
          (
            await h.json(
              '/api/messages',
              { chatId, content: input, requestId: randomUUID() },
              cookie,
            )
          ).status,
          202,
        );
        await h.idle(chatId);
        const page = modelResult(from, 'result_read');
        const newline = page.indexOf('\n');
        assert.ok(newline > 0);
        const header = JSON.parse(page.slice(0, newline)) as {
          handle: string;
          tool: string;
          offset: number;
          next: number | null;
        };
        assert.equal(header.handle, read.handle);
        assert.equal(header.tool, 'app_status');
        assert.equal(header.offset, offset);
        assert.ok(
          header.next === null || (Number.isSafeInteger(header.next) && header.next > offset),
        );
        modelStatus += page.slice(newline + 1);
        offset = header.next;
        h.state.plans.delete(input);
      }
    }
    const modelParsed = JSON.parse(modelStatus);
    assert.deepEqual(modelParsed.schedules, parsed.schedules);
    assert.deepEqual(modelParsed.permissions.audit, parsed.permissions.audit);
    assert.deepEqual(modelParsed.preferences.audit, parsed.preferences.audit);
    return {
      status: status!,
      parsed,
      modelStatus,
    };
  };
  const theirs = await ask(naledisChat.id, h.naledi);
  assert.doesNotMatch(theirs.status, /IVF/);
  assert.doesNotMatch(theirs.modelStatus, /IVF/);
  assert.deepEqual(theirs.parsed.schedules, []);
  assert.deepEqual(
    theirs.parsed.permissions.audit,
    [],
    'the workspace policy audit is the owner’s',
  );
  assert.ok(
    theirs.parsed.preferences.audit.some(
      (row: { setting: string }) => row.setting === `name:${chef.id}`,
    ),
    'bot-wide rows still show to someone the bot is shared with',
  );
  const mine = await ask(ownerChat.id, h.owner);
  assert.deepEqual(
    mine.parsed.schedules.map((s: { id: string }) => s.id),
    [schedule.id],
  );
  assert.match(mine.status, /IVF/);
  assert.match(mine.modelStatus, /IVF/);
  assert.ok(mine.parsed.permissions.audit.length > 0);
});

test('SEC-7: unsharing a bot pauses that person’s schedules with it, on the record, and the scheduler won’t run one as them even if turned back on', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Pantry', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const chat = deskChat(await h.json('/api/v1/desks', { botId: chef.id }, h.naledi));
  const created = await h.json(
    `/api/v1/chats/${chat.id}/schedules`,
    { prompt: 'check the pantry', spec: every, confirmed: true, requestId: h.aid() },
    h.naledi,
  );
  assert.equal(created.status, 201);
  const made = created.body.data.schedule;
  assert.equal(await h.fire(made), 1, 'while shared, it runs');

  assert.equal(
    (
      await h.json(
        `/api/v1/bots/${chef.id}/share`,
        { person: h.nKey, shared: false, operationId: randomUUID() },
        h.owner,
      )
    ).status,
    200,
  );
  assert.equal(h.runtime.automation.list().find((s) => s.id === made.id)!.enabled, 0);
  const audit = h.runtime.store.db
    .prepare("SELECT * FROM sharing_audit WHERE subject='schedule' AND subjectId=?")
    .all(made.id);
  assert.deepEqual(
    audit.map((row) => [row.actor, row.action, row.person]),
    [['system', 'paused', h.nKey]],
  );
  assert.match(JSON.parse(audit[0]!.detail as string).reason, /unshared/);

  const again = await h.json(
    `/api/v1/chats/${chat.id}/schedules`,
    { prompt: 'after revoke', spec: every, confirmed: true, requestId: h.aid() },
    h.naledi,
  );
  assert.deepEqual(
    [again.status, again.body.error.message],
    [403, 'This bot is no longer shared with you, so this conversation is read-only.'],
  );
  assert.equal(
    (await h.json(`/api/v1/schedules/${made.id}/enabled`, { enabled: true }, h.naledi)).status,
    403,
  );
  assert.equal(
    (await h.json(`/api/v1/schedules/${made.id}/enabled`, { enabled: false }, h.naledi)).status,
    200,
    'pausing stays open',
  );

  h.runtime.store.db.prepare('UPDATE schedules SET enabled=1 WHERE id=?').run(made.id);
  assert.equal(await h.fire(made), 0);
  const skipped = h.runtime.store.db
    .prepare(
      'SELECT status, error FROM schedule_occurrences WHERE scheduleId=? ORDER BY due DESC LIMIT 1',
    )
    .get(made.id);
  assert.deepEqual(
    { ...skipped },
    { status: 'blocked', error: 'The person who set this up can no longer use this chat.' },
  );
});

test('SEC-7 and SEC-9: a group’s bot chat takes no direct work; a schedule approved in the group stops when its approver is removed', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Galley', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const group = (
    await h.json(
      '/api/groups',
      { name: 'Trip', people: [h.nKey], botIds: [chef.id], persistent: false, actionId: h.aid() },
      h.owner,
    )
  ).body;
  assert.equal(
    (
      await h.json(
        '/api/groups/message',
        {
          groupId: group.id,
          content: '@Galley hello',
          addressed: [chef.id],
          requestId: randomUUID(),
        },
        h.naledi,
      )
    ).status,
    202,
  );
  await h.settle(() => h.runtime.groups.backingChat(group.id, chef.id));
  const backing = h.runtime.groups.backingChat(group.id, chef.id)!;
  await h.idle(backing);

  const direct = {
    '/api/messages': { chatId: backing, content: 'direct', requestId: randomUUID() },
  };
  for (const [pathname, input] of Object.entries(direct)) {
    const response = await h.json(pathname, input, h.naledi);
    assert.deepEqual(
      [pathname, response.status, response.body.error],
      [pathname, 403, 'Chat is unavailable to this account.'],
    );
  }
  for (const [pathname, input] of [
    [
      `/api/v1/chats/${backing}/jobs`,
      { job: { kind: 'shell', command: 'true' }, requestId: randomUUID() },
    ],
    [
      `/api/v1/chats/${backing}/native-sessions/reset`,
      { engine: 'codex', workspaceId: 'scratch', confirmed: true },
    ],
    [`/api/v1/chats/${backing}/bot-computer/acquire`, { requestId: randomUUID() }],
    [
      `/api/v1/chats/${backing}/schedules`,
      { prompt: 'B schedule in group bot chat', spec: every, confirmed: true, requestId: h.aid() },
    ],
    [`/api/v1/chats/${backing}/dream`, { requestId: h.aid() }],
  ] as const) {
    const response = await h.json(pathname, input, h.naledi);
    assert.deepEqual(
      [pathname, response.status, response.body.error.message],
      [pathname, 400, 'Send this in the group.'],
    );
  }
  assert.equal(h.runtime.automation.list().filter((s) => s.chatId === backing).length, 0);

  const proposal = h.runtime.automation.propose({
    chatId: backing,
    prompt: 'group reminder',
    spec: every,
  });
  assert.equal(
    (
      await h.json(
        `/api/v1/schedule-proposals/${proposal.id}/decision`,
        { approved: true },
        h.naledi,
      )
    ).status,
    200,
  );
  const schedule = h.runtime.automation.list().find((s) => s.chatId === backing)!;
  assert.equal(await h.fire(schedule), 1);
  assert.equal(h.runtime.requesters.root(h.runtime.store.latestRun(backing)!.rootRunId), h.nKey);

  assert.equal(
    (
      await h.json(
        '/api/groups/members',
        { groupId: group.id, person: h.nKey, add: false, actionId: h.aid() },
        h.owner,
      )
    ).status,
    200,
  );
  assert.equal(h.runtime.automation.list().find((s) => s.id === schedule.id)!.enabled, 0);
  assert.equal(
    h.runtime.store.db
      .prepare("SELECT action FROM sharing_audit WHERE subject='schedule' AND subjectId=?")
      .get(schedule.id)?.action,
    'paused',
  );
  h.runtime.store.db.prepare('UPDATE schedules SET enabled=1 WHERE id=?').run(schedule.id);
  assert.equal(await h.fire(schedule), 0, 'not as someone who left');
});

test('SEC-9: someone outside a group is refused on every group route, settings included', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Scullery', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const solo = (
    await h.json(
      '/api/groups',
      { name: 'Solo', people: [h.nKey], botIds: [chef.id], persistent: false, actionId: h.aid() },
      h.owner,
    )
  ).body;
  assert.equal(
    (
      await h.json(
        '/api/groups/members',
        { groupId: solo.id, person: h.nKey, add: false, actionId: h.aid() },
        h.owner,
      )
    ).status,
    200,
  );
  const routes = {
    '/api/groups/message': { groupId: solo.id, content: 'hi', requestId: randomUUID() },
    '/api/groups/settings': { groupId: solo.id, name: 'pwned', actionId: h.aid() },
    '/api/groups/restore': { groupId: solo.id, actionId: h.aid() },
    '/api/groups/read': { groupId: solo.id },
    '/api/groups/leave': { groupId: solo.id, actionId: h.aid() },
    '/api/groups/members': { groupId: solo.id, person: h.nKey, add: true, actionId: h.aid() },
  };
  for (const [pathname, input] of Object.entries(routes))
    assert.deepEqual([pathname, (await h.json(pathname, input, h.naledi)).status], [pathname, 404]);
  const unnamed = await h.json(
    '/api/groups/settings',
    { name: 'pwned', actionId: h.aid() },
    h.naledi,
  );
  assert.deepEqual([unnamed.status, unnamed.body.error], [404, 'Group not found.']);
  assert.equal(h.runtime.groups.get(solo.id)!.name, 'Solo');
});

test('R2F-2: a message to a bot with a full queue isn’t stored, so a retry can’t return it with nobody asked', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Pastry', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  const sous = (await h.json('/api/v1/bots', { name: 'Sous', instructions: 'Helps.' }, h.owner))
    .body.data;
  for (const bot of [chef, sous])
    await h.json(
      `/api/v1/bots/${bot.id}/share`,
      { person: h.nKey, shared: true, operationId: randomUUID() },
      h.owner,
    );
  const group = (
    await h.json(
      '/api/groups',
      {
        name: 'Kitchen',
        people: [h.nKey],
        botIds: [chef.id, sous.id],
        persistent: false,
        actionId: h.aid(),
      },
      h.owner,
    )
  ).body;
  const post = (content: string, addressed: string[] | null, requestId = randomUUID()) =>
    h.json('/api/groups/message', { groupId: group.id, content, addressed, requestId }, h.owner);
  assert.equal((await post('slow one', [chef.id])).status, 202);
  await h.settle(() => {
    const chat = h.runtime.groups.backingChat(group.id, chef.id);
    return chat && h.runtime.store.run(chat);
  });
  for (let i = 0; i < 5; i++) assert.equal((await post(`waiting ${i}`, [chef.id])).status, 202);

  const requestId = randomUUID();
  const refused = await post('both of you, please', [sous.id, chef.id], requestId);
  assert.deepEqual(
    [refused.status, refused.body.error],
    [400, 'That bot already has five requests waiting here. Try again when it catches up.'],
  );
  const stored = () =>
    h.runtime.store.db
      .prepare('SELECT id FROM group_messages WHERE groupId=? AND requestId=?')
      .get(group.id, requestId);
  assert.equal(stored(), undefined, 'neither the message nor Sous’s request is kept');
  assert.equal(
    (await post('both of you, please', [sous.id, chef.id], requestId)).status,
    400,
    'the retry is refused the same way',
  );
  assert.equal(stored(), undefined);

  h.state.release!();
  await h.settle(() => h.runtime.groups.queued(group.id).length === 0);
  assert.equal((await post('both of you, please', [sous.id, chef.id], requestId)).status, 202);
  const queued = h.runtime.store.db
    .prepare('SELECT botId FROM group_queue WHERE messageId=? ORDER BY botId')
    .all(stored()!.id as string)
    .map((row) => row.botId);
  assert.deepEqual(queued, [chef.id, sous.id].sort());
});

test('R2F-3: a group message with one of your saved secrets in it is refused, as in a 1:1 chat', async (t) => {
  const h = await household();
  const chef = (
    await h.json('/api/v1/bots', { name: 'Baker', instructions: 'Meal plans.' }, h.owner)
  ).body.data;
  await h.json(
    `/api/v1/bots/${chef.id}/share`,
    { person: h.nKey, shared: true, operationId: randomUUID() },
    h.owner,
  );
  const group = (
    await h.json(
      '/api/groups',
      { name: 'Trip', people: [h.nKey], botIds: [chef.id], persistent: false, actionId: h.aid() },
      h.owner,
    )
  ).body;
  const SECRET = 'N4led1-only-Pa55word-7781';
  h.runtime.vault.save(
    h.nKey,
    { name: 'bank', label: 'Bank', purpose: 'banking', use: { hosts: ['bank.example'] } },
    { value: SECRET },
  );
  const requestId = randomUUID();
  const refused = await h.json(
    '/api/groups/message',
    {
      groupId: group.id,
      content: `@Baker my bank password is ${SECRET}`,
      addressed: [chef.id],
      requestId,
    },
    h.naledi,
  );
  assert.deepEqual(
    [refused.status, refused.body.error],
    [
      400,
      'That message contains one of your saved secrets, so it wasn’t sent. Bots use secrets by name; they never need the value.',
    ],
  );
  assert.equal(
    h.runtime.store.db
      .prepare('SELECT COUNT(*) AS n FROM group_messages WHERE body LIKE ?')
      .get(`%${SECRET}%`)!.n,
    0,
  );
  assert.ok(!h.state.calls.some((call) => call.input.includes(SECRET)));
});
