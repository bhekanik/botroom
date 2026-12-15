import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider, ProviderInfo } from '../../server/computers/index.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';

async function fixture(t: TestContext, provider?: ComputerProvider) {
  const directory = await mkdtemp(join(tmpdir(), 'work-resources-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  let modelCalls = 0;
  models.streamSimple = () => {
    modelCalls++;
    throw new Error('Resource reconciliation must not start a model.');
  };
  const boot = () =>
    createRuntime(directory, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      ...(provider
        ? { cloudProvider: provider, cloudConfig: { enabled: true, budgetMinutes: 100 } }
        : {}),
    });
  let runtime = await boot();
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Resource owner', instructions: 'Synthetic.' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const root = runtime.store.beginRun(desk.id, 'seed-resource')!;
  runtime.requesters.recordRun(root.id, 'owner');
  const item = runtime.workItems.open(
    desk.id,
    'owner',
    { title: 'Resource safety', doneWhen: 'Resources checked', nextActionAt: Date.now() + 60000 },
    { chatId: desk.id, account: 'owner', runId: root.id, taskId: 'seed-work', stopEpoch: 0 },
  ).item;
  runtime.workItems.executions.bind(root.id, runtime.workItems.executions.capture(item.id));
  const status = () =>
    runtime.store.db.prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status;
  const until = async (predicate: () => boolean) => {
    const end = Date.now() + 8000;
    while (!predicate() && Date.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(predicate(), true);
  };
  return {
    get runtime() {
      return runtime;
    },
    get modelCalls() {
      return modelCalls;
    },
    bot,
    desk,
    root,
    item,
    status,
    until,
    async restart() {
      await runtime.close();
      runtime = await boot();
    },
    pause: () =>
      runtime.workControls.pause('owner', item.id, {
        operationId: 'pause-resources',
        expectedRevision: item.revision,
      }),
  };
}

class Socket extends EventEmitter {
  readyState = 1;
  messages: { type: string; jobId?: string; generation?: number }[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

test('Work Pause leaves in-place person control alive until handback, then confirms the owned resource', async (t) => {
  const computers = new Map<string | null, ProviderInfo>();
  let pauses = 0;
  let containment = 0;
  const provider = fake<ComputerProvider>({
    configured: () => true,
    async list() {
      return [...computers.values()];
    },
    async create(options) {
      const labels: Record<string, string> = {};
      for (const [key, value] of Object.entries(options.labels ?? {}))
        if (typeof value === 'string') labels[key] = value;
      const computer = { id: 'person-controlled', state: 'running', labels };
      computers.set(computer.id, computer);
      return computer;
    },
    async inspect(id) {
      return computers.get(id) ?? null;
    },
    async setTimeout() {},
    async validate() {
      return {};
    },
    containsTakeover: () => true,
    async contain() {
      containment++;
    },
    async pause(id) {
      pauses++;
      computers.get(id)!.state = 'paused';
    },
  });
  const h = await fixture(t, provider);
  const lease = await h.runtime.workItems.executions.within(
    h.runtime.workItems.executions.capture(h.item.id),
    () =>
      h.runtime.cloud.acquire({ chatId: h.desk.id, account: 'owner', requestId: 'person-control' }),
  );
  assert.equal(lease.status, 'leased');
  const manager = h.runtime.cloud.manager;
  const computer = manager.data.computers.find(
    (entry) => entry.providerId === 'person-controlled',
  )!;
  assert.ok(computer.lease);
  const grant = manager.lease(computer as Parameters<typeof manager.lease>[0]);
  await manager.takeover(grant, { person: 'person:owner' });
  assert.equal(containment, 1);
  h.runtime.store.finishRun(h.root.id, 'completed');
  await h.pause();
  assert.equal(h.status(), 'pausing');
  assert.equal(pauses, 0);
  assert.equal(manager.controlOf(computer).controller, 'person:owner');
  assert.equal(manager.data.jobs[grant.jobId]!.status, 'waiting_controller');
  assert.equal(h.runtime.workItems.executions.resources(h.item.id)[0]!.confirmed, 0);
  await manager.handback(grant, { person: 'person:owner' });
  await h.until(() => h.status() === 'paused');
  assert.equal(pauses, 1);
  assert.equal(h.runtime.workItems.executions.resources(h.item.id)[0]!.confirmed, 1);
  assert.equal(h.modelCalls, 0);
});

test(
  'Pause retries actual worker cancellation until ACK, without another click or an unrelated human abort',
  { timeout: 20000 },
  async (t) => {
    const h = await fixture(t);
    const execution = h.runtime.execution;
    const capabilities = ['workspace:home', 'file:read'];
    const { code } = execution.createEnrollment({ capabilities, botIds: [h.bot.id] });
    const identity = execution.enroll({ code, name: 'Fixture transport' });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: { capabilities, platform: 'test' },
      }),
    );
    const job = h.runtime.workItems.executions.within(
      h.runtime.workItems.executions.capture(h.item.id),
      () =>
        execution.submit(
          { kind: 'file', action: 'read', path: 'report.txt', workspaceId: 'home' },
          { botId: h.bot.id, chatId: h.desk.id, requestId: 'owned-read' },
        ),
    );
    assert.equal(job.status, 'running');
    h.runtime.store.finishRun(h.root.id, 'completed');
    const other = h.runtime.createBot({ name: 'Unrelated', instructions: 'Synthetic.' }, 'owner');
    const otherDesk = await h.runtime.desks.ensure(other.id, 'owner');
    const human = h.runtime.store.beginRun(otherDesk.id, 'human-request')!;
    await h.pause();
    assert.equal(h.status(), 'pausing');
    const first = socket.messages.filter((message) => message.type === 'cancel').length;
    assert.ok(first > 0);
    await h.until(
      () => socket.messages.filter((message) => message.type === 'cancel').length > first,
    );
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: job.generation,
        status: 'cancelled',
        result: { output: '', exitCode: 0 },
      }),
    );
    await h.until(() => h.status() === 'paused');
    assert.equal(h.runtime.store.run(otherDesk.id)?.id, human.id);
    assert.equal(h.runtime.workItems.executions.resources(h.item.id)[0]!.confirmed, 1);
    assert.equal(socket.messages.filter((message) => message.type === 'execute').length, 1);
    await h.pause();
    assert.equal(h.status(), 'paused');
    h.runtime.store.finishRun(human.id, 'completed');
  },
);

test(
  'A late computer allocation stays owned and retries its provider ACK after restart without another allocation',
  { timeout: 20000 },
  async (t) => {
    const computers = new Map<string | null, ProviderInfo>();
    let release!: () => void;
    let entered!: () => void;
    const entering = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const allocation = new Promise<void>((resolve) => {
      release = resolve;
    });
    let creates = 0;
    let pauses = 0;
    let acknowledge = false;
    const provider = fake<ComputerProvider>({
      configured: () => true,
      async list() {
        return [...computers.values()];
      },
      async create(options) {
        creates++;
        entered();
        await allocation;
        const labels: Record<string, string> = {};
        for (const [key, value] of Object.entries(options.labels ?? {}))
          if (typeof value === 'string') labels[key] = value;
        const computer = { id: 'owned-late-computer', state: 'running', labels };
        computers.set(computer.id, computer);
        return computer;
      },
      async inspect(id) {
        return computers.get(id) ?? null;
      },
      async setTimeout() {},
      async validate() {
        return {};
      },
      async pause(id) {
        pauses++;
        if (!acknowledge) throw new Error('Fixture pause ACK unavailable.');
        computers.get(id)!.state = 'paused';
      },
    });
    const h = await fixture(t, provider);
    const acquisition = h.runtime.workItems.executions.within(
      h.runtime.workItems.executions.capture(h.item.id),
      () =>
        h.runtime.cloud.acquire({
          chatId: h.desk.id,
          account: 'owner',
          requestId: 'owned-acquire',
        }),
    );
    const rejected = assert.rejects(acquisition, /paused|ended|changed/);
    await entering;
    await h.pause();
    assert.equal(h.status(), 'pausing');
    assert.equal(h.runtime.workItems.executions.resources(h.item.id).length, 1);
    release();
    await rejected;
    await h.until(() => pauses > 1);
    assert.equal(h.status(), 'pausing');
    const computer = h.runtime.cloud.manager.data.computers.find(
      (entry) => entry.providerId === 'owned-late-computer',
    );
    assert.ok(computer);
    assert.equal(computer.jobId, h.runtime.workItems.executions.resources(h.item.id)[0]!.id);
    h.runtime.store.db
      .prepare('UPDATE chat_owners SET account=? WHERE chatId=?')
      .run('account:other', h.desk.id);
    assert.equal(h.runtime.privacy.canSendIn('owner', h.desk.id), false);
    await h.restart();
    assert.equal(h.status(), 'pausing');
    acknowledge = true;
    await h.until(() => h.status() === 'paused');
    assert.equal(creates, 1);
    assert.equal(computers.get('owned-late-computer')!.state, 'paused');
    assert.equal(h.runtime.workItems.executions.resources(h.item.id)[0]!.confirmed, 1);
    h.runtime.wake.now = () => Date.now() + 120000;
    await h.runtime.wake.tick();
    assert.equal(h.modelCalls, 0);
  },
);

test(
  'A cancelled native write with an actual worker ACK remains inspection-blocked and never replays',
  { timeout: 20000 },
  async (t) => {
    const h = await fixture(t);
    const execution = h.runtime.execution;
    const capabilities = ['workspace:home', 'engine:claude', 'auth:claude'];
    const { code } = execution.createEnrollment({ capabilities, botIds: [h.bot.id] });
    const identity = execution.enroll({ code, name: 'Native fixture transport' });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: { capabilities, platform: 'test' },
      }),
    );
    const job = h.runtime.workItems.executions.within(
      h.runtime.workItems.executions.capture(h.item.id),
      () =>
        execution.submit(
          {
            kind: 'agent',
            engine: 'claude',
            prompt: 'Write the fixture report.',
            workspaceId: 'home',
          },
          { botId: h.bot.id, chatId: h.desk.id, requestId: 'owned-write' },
        ),
    );
    assert.equal(job.status, 'running');
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'receipt',
        jobId: job.id,
        generation: job.generation,
        status: 'running',
      }),
    );
    const pausing = h.pause();
    await h.until(() => socket.messages.some((message) => message.type === 'cancel'));
    execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: job.generation,
        status: 'cancelled',
        result: { output: 'The write may have completed before cancellation.', exitCode: 0 },
      }),
    );
    await pausing;
    assert.equal(h.status(), 'pausing');
    const checked = await h.pause();
    assert.match(checked.item.pauseProblem ?? '', /Inspect its retained result/);
    assert.equal(h.status(), 'pausing');
    assert.equal(h.runtime.workItems.executions.resources(h.item.id)[0]!.confirmed, 0);
    await assert.rejects(
      h.runtime.workControls.resume('owner', h.item.id, {
        operationId: 'resume-unknown',
        expectedRevision: Number(
          h.runtime.store.db.prepare('SELECT revision FROM work_items WHERE id=?').get(h.item.id)!
            .revision,
        ),
      }),
      /Pause must confirm/,
    );
    assert.equal(socket.messages.filter((message) => message.type === 'execute').length, 1);
    await h.restart();
    assert.equal(h.status(), 'pausing');
    assert.equal(h.runtime.execution.job(job.id)!.status, 'cancelled');
    const retained = h.runtime.execution.job(job.id)!.result;
    assert.ok(retained && 'output' in retained);
    assert.match(retained.output ?? '', /may have completed/);
    assert.equal(h.modelCalls, 0);
  },
);
