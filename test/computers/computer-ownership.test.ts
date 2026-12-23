import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Store } from '../../server/store/store.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { ownsAllHosts } from '../../server/computers/computer-access.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1, workspaceFor } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, JsonObject, ToolResultMessage } from '@earendil-works/pi-ai';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';
import type { Access } from '../../server/access/index.ts';
import { savedNotes } from '../support/notes.ts';

type Call = [string, JsonObject];
type PlanStep = Call | ((results: ToolResultMessage[]) => Call);
type Frame = { type: string; generation: number; job: { id: string; kind: string } };

const B = 'account:b-account';
const CAPS = ['workspace:scratch', 'tool:node', 'engine:codex', 'auth:codex', 'exec:general'];

function models(plans: Map<string, PlanStep[]>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const step = plan[results.length];
    const next = typeof step === 'function' ? step(results) : step;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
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
const resultText = (results: ToolResultMessage[]) =>
  results
    .at(-1)
    ?.content?.map((c: { type: string; text?: string }) => c.text)
    .join('') ?? '';

let shared: Awaited<ReturnType<typeof buildHousehold>> | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});
async function household() {
  shared ??= await buildHousehold();
  const { runtime, plans, frames } = shared;
  plans.clear();
  const seen = new Set(runtime.execution.jobs().map((job) => job.id));
  const skip = new Map([...frames].map(([name, list]) => [name, list.length]));
  return {
    ...shared,
    executes: (name: string) =>
      frames
        .get(name)!
        .slice(skip.get(name))
        .filter((f) => f.type === 'execute'),
    jobs: () => runtime.execution.jobs().filter((job) => !seen.has(job.id)),
  };
}
async function buildHousehold() {
  const plans = new Map<string, PlanStep[]>();
  const dir = await mkdtemp(join(tmpdir(), 'botroom-ownership-'));
  const runtime = await createRuntime(dir, {
    models: models(plans),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const frames = new Map<string, Frame[]>();
  const pair = (name: string, account: string, freeMemory: number) => {
    const { code } = runtime.execution.createEnrollment({
      capabilities: CAPS,
      botIds: ['*'],
      access: 'full',
      account,
    });
    const identity = runtime.execution.enroll({ code, name });
    const socket = new EventEmitter() as EventEmitter & WorkerSocket;
    socket.readyState = 1;
    socket.close = () => {
      socket.readyState = 3;
      socket.emit('close');
    };
    frames.set(name, []);
    socket.send = (json) => {
      const frame: Frame = JSON.parse(json);
      frames.get(name)!.push(frame);
      if (frame.type === 'execute')
        queueMicrotask(() =>
          runtime.execution.receive(
            identity.workerId,
            fake<WorkerMessage>({
              type: 'complete',
              jobId: frame.job.id,
              generation: frame.generation,
              status: 'completed',
              result: {
                output: `ran on ${name}`,
                exitCode: 0,
                ...(frame.job.kind === 'agent'
                  ? { engine: 'codex', sessionId: `thread-${randomUUID()}` }
                  : {}),
              },
            }),
          ),
        );
    };
    runtime.execution.attach(identity.workerId, socket);
    runtime.execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: { capabilities: CAPS, platform: 'darwin', resources: { freeMemory } },
      }),
    );
    return identity;
  };
  const alpha = pair('Alpha Mac', 'owner', 1000);
  const beta = pair('Beta Mac', B, 10);
  const bot = runtime.createBot({ name: 'Helper' });
  const send = async (account: string, text: string, chatId?: string) => {
    if (account === B)
      runtime.store.db
        .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
        .run(bot.id, B, 'owner', Date.now());
    const chat = chatId ? { id: chatId } : await runtime.createChat(bot.id, '', null, account);
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
    return chat;
  };
  return { runtime, dir, plans, frames, alpha, beta, bot, send };
}

test('another account’s request never runs on your computer: command, native, file and shell; its own computer works', async (t) => {
  const h = await household();
  h.plans.set('B command', [
    ['worker_command', { command: 'node', args: ['--version'], workspaceId: 'scratch' }],
  ]);
  h.plans.set('B native', [
    ['native_agent', { engine: 'codex', workspaceId: '~', prompt: 'tidy' }],
  ]);
  h.plans.set('B shell on Alpha', [
    ['computer_run', { computer: 'Alpha Mac', command: 'ls', intent: 'List the home folder' }],
  ]);
  h.plans.set('B shell on its own', [
    ['computer_run', { computer: 'Beta Mac', command: 'ls', intent: 'List the home folder' }],
  ]);
  h.plans.set('A command', [
    ['worker_command', { command: 'node', args: ['--version'], workspaceId: 'scratch' }],
  ]);
  await h.send(B, 'B command');
  await h.send(B, 'B native');
  await h.send(B, 'B shell on Alpha');
  await h.send(B, 'B shell on its own');
  assert.equal(h.executes('Alpha Mac').length, 0, 'nothing B asked for reached Alpha');
  assert.deepEqual(
    h.executes('Beta Mac').map((f) => f.job.kind),
    ['command', 'agent', 'shell'],
  );
  const jobs = h.jobs();
  assert.ok(jobs.every((job) => job.requester === B));
  assert.ok(
    jobs.every((job) => !JSON.stringify(job).includes('Alpha')),
    'no reason or event names the other account’s computer',
  );
  await h.send('owner', 'A command');
  assert.equal(h.executes('Alpha Mac').length, 1, 'the owner’s request uses the owner’s computer');
  const chat = await h.runtime.createChat(h.bot.id);
  assert.throws(
    () =>
      h.runtime.execution.submit(
        {
          kind: 'file',
          action: 'list',
          path: '.',
          workspaceId: 'scratch',
          workerId: h.alpha.workerId,
        },
        { botId: h.bot.id, chatId: chat.id, requestId: 'pinned', account: B },
      ),
    /No computer with that ID/,
  );
});

test('B’s computer_inventory lists only B’s computers', async (t) => {
  const h = await household();
  h.plans.set('what can you use', [
    ['computer_inventory', {}],
    (results: ToolResultMessage[]): Call => [
      'remember',
      { note: { title: 'inventory', body: resultText(results).slice(0, 3900) } },
    ],
  ]);
  await h.send(B, 'what can you use');
  const seen = savedNotes(h.runtime, h.bot.id).find((m) => m.key === 'inventory')!.value;
  assert.match(seen, /Beta Mac/);
  assert.doesNotMatch(seen, /Alpha Mac/);
});

test('a delegated sub-chat and a scheduled task run as the account that asked or approved', async (t) => {
  const h = await household();
  const colleague = h.runtime.createBot({ name: 'Colleague' });
  h.runtime.store.db
    .prepare('INSERT INTO bot_shares VALUES (?,?,?,?)')
    .run(colleague.id, B, 'owner', Date.now());
  h.plans.set('ask your colleague', [
    ['message_bot', { bot: colleague.id, message: 'Colleague: run node' }],
  ]);
  h.plans.set('Colleague: run node', [
    ['worker_command', { command: 'node', args: ['--version'], workspaceId: 'scratch' }],
  ]);
  await h.send(B, 'ask your colleague');
  assert.equal(h.executes('Alpha Mac').length, 0);
  assert.equal(h.executes('Beta Mac').length, 1);

  h.plans.set('Scheduled task', [
    ['worker_command', { command: 'node', args: ['--version'], workspaceId: 'scratch' }],
  ]);
  h.runtime.store.db
    .prepare('INSERT OR IGNORE INTO bot_shares VALUES (?,?,?,?)')
    .run(h.bot.id, B, 'owner', Date.now());
  const chat = await h.runtime.createChat(h.bot.id, '', null, B);
  const schedule = h.runtime.automation.create(
    { chatId: chat.id, prompt: 'check node', spec: { type: 'interval', minutes: 60 } },
    { reviewed: true, account: B },
  );
  h.runtime.store.db
    .prepare('UPDATE schedules SET nextDue=? WHERE id=?')
    .run(Date.now() - 1000, schedule.id);
  await h.runtime.automation.tick();
  for (let i = 0; i < 600 && h.executes('Beta Mac').length < 2; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(h.executes('Beta Mac').length, 2);
  assert.equal(h.executes('Alpha Mac').length, 0);
});

test('bot computers on paired hosts are only for the account that owns the hosts', async (t) => {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  t.after(() => {
    execution.close();
    store.close();
  });
  const { code } = execution.createEnrollment({
    capabilities: ['computer:host'],
    botIds: ['*'],
    access: 'off',
    account: 'owner',
  });
  execution.enroll({ code, name: 'Host' });
  assert.equal(ownsAllHosts(execution.workers(), 'owner'), true);
  assert.equal(ownsAllHosts(execution.workers(), B), false);
  const cloud = new Cloud(store, { config: { enabled: false } });
  cloud.hostsAllowed = (account) => ownsAllHosts(execution.workers(), account);
  const bot = store.createBot({ name: 'Bot', instructions: 'x', provider: 'p', model: 'm' });
  store.addChat('chat', bot.id, 'Chat');
  await assert.rejects(
    cloud.acquire({ chatId: 'chat', requestId: 'r', account: B }),
    /another account added/,
  );
  assert.throws(
    () => cloud.act({ jobId: 'x', chatId: 'chat', action: { type: 'screenshot' }, account: B }),
    /another account added/,
  );
  assert.equal(
    (await cloud.acquire({ chatId: 'chat', requestId: 'r', account: 'owner' })).status,
    'waiting_resource',
    'the owner reaches the provider (disabled here)',
  );
});

test('computers enrolled before ownership belong to the workspace owner', (t) => {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  t.after(() => {
    execution.close();
    store.close();
  });
  store.db
    .prepare(
      "INSERT INTO execution_workers(id,name,tokenHash,capabilities,bots) VALUES ('old','Old Mac','x','[\"workspace:scratch\",\"tool:node\"]','[\"*\"]')",
    )
    .run();
  assert.equal(execution.workers()[0]!.account, 'owner');
  assert.throws(() => execution.setAccess('old', 'full', B), /not found/);
  assert.equal(execution.setAccess('old', 'ask', 'owner').changed, true);
});

test('over HTTP, another account can add and use its own computer but can’t see, change or decide yours', async (t) => {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  t.after(() => {
    execution.close();
    store.close();
  });
  const bot = store.createBot({ name: 'Bot', instructions: 'x', provider: 'p', model: 'm' });
  store.addChat('chat', bot.id, 'Chat');
  const { code } = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'ask',
    account: 'owner',
  });
  const mine = execution.enroll({ code, name: 'Owner Mac' });
  const socket = new EventEmitter() as EventEmitter & WorkerSocket;
  socket.readyState = 1;
  socket.send = () => {};
  socket.close = () => {};
  execution.attach(mine.workerId, socket);
  execution.receive(
    mine.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: { capabilities: ['exec:general'] },
    }),
  );
  const pending = execution.submit(
    { kind: 'shell', command: 'ls', workerId: mine.workerId },
    { botId: bot.id, chatId: 'chat', requestId: 'r' },
  );
  const card = policy.cards('chat').find((c) => c.payload.jobId === pending.id)!;
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const runtime = fake<HttpRuntime & Parameters<typeof workspaceFor>[0] & { models: unknown[] }>({
    store,
    execution,
    policy,
    models: [],
    snapshot: async () => ({ workers: execution.workers() }),
    chatOperationReferences: {},
    requestDispatches: {},
    inputEvidence: {} as HttpRuntime['inputEvidence'],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: (path: string, body: unknown) =>
      viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      }),
    state: () => workspaceFor(runtime, { accountId: who, owner: who === 'bk' }),
  });
  const partner = as('b-account'),
    owner = as('bk');
  for (const [path, body] of [
    [
      `/api/v1/policy-cards/${card.id}/decision`,
      { fingerprint: card.fingerprint, decision: 'allow' },
    ],
  ] satisfies [string, object][])
    assert.equal((await partner.post(path, body)).status, 403, path);
  assert.equal(execution.access.level(mine.workerId), 'ask');
  assert.equal(execution.workers().find((w) => w.id === mine.workerId)!.revoked, 0);
  assert.equal(policy.card(card.id)!.status, 'pending');
  assert.deepEqual((await partner.state()).workers, []);
  const enrollment = execution.createEnrollment({
    capabilities: [],
    botIds: ['*'],
    access: 'full',
    account: B,
  });
  const theirs = execution.enroll({ code: enrollment.code, name: 'Partner Mac' });
  assert.deepEqual(
    (await partner.state()).workers!.map((w) => w.name),
    ['Partner Mac'],
  );
  assert.deepEqual(
    (await owner.state()).workers!.map((w) => w.name),
    ['Owner Mac'],
  );
  assert.equal(execution.access.account(theirs.workerId), B);
  execution.setAccess(theirs.workerId, 'ask', B);
  assert.equal(
    (
      await owner.post(`/api/v1/policy-cards/${card.id}/decision`, {
        fingerprint: card.fingerprint,
        decision: 'deny',
      })
    ).status,
    200,
  );
  const audited = async (who: typeof owner) =>
    (
      (await who.state()).computerAudit as { workerName: string; event: string; decision: string }[]
    ).map((row) => [row.workerName, row.event, row.decision]);
  assert.deepEqual(await audited(owner), [
    ['Owner Mac', 'decision', 'denied'],
    ['Owner Mac', 'decision', 'asked'],
  ]);
  assert.deepEqual(await audited(partner), [['Partner Mac', 'access', 'ask']]);
});
