import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { AccessReviews, TodoOperations } from '../../server/policy/governance.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type {
  DispatchedJob,
  Job,
  WorkerMessage,
  WorkerSocket,
} from '../../server/execution/index.ts';
import type { CardPayload } from '../../server/policy/policy-records.ts';

type Sent = { type: string; job: DispatchedJob & { args: string[] } };
type FakeSocket = EventEmitter & WorkerSocket & { messages: Sent[] };
type Items = { access?: string; items?: { title: string; notes?: string }[] };

function fixture(t: TestContext, { cloudEnabled = false } = {}) {
  const store = new Store(':memory:');
  const a = store.createBot({
    name: 'A',
    instructions: 'A',
    provider: 'fixture',
    model: 'fixture',
  });
  const b = store.createBot({
    name: 'B',
    instructions: 'B',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('a', a.id, 'A');
  store.addChat('b', b.id, 'B');
  const execution = new Execution(store.db);
  const policy = new Policy(store);
  execution.policy = policy;
  let allocations = 0;
  const cloud = new Cloud(store, {
    config: {
      enabled: cloudEnabled,
      apiKey: 'fixture-not-a-real-key',
      budgetMinutes: 100,
      allowedBots: [a.id, b.id],
    },
    provider: fake<ComputerProvider>({
      list: async () => [],
      create: async () => {
        allocations++;
        throw new Error('No allocation authorized by this test.');
      },
    }),
  });
  const access = new AccessReviews(store, execution, policy, cloud);
  policy.applyAccess = (payload, revision) => access.apply(payload, revision);
  policy.changed = () => {
    access.refreshBudget();
    execution.tick();
  };
  const todos = new TodoOperations(store, execution);
  const caps = [
    'workspace:scratch',
    'workspace:other',
    'workspace:personal',
    'file:read',
    'file:write',
    'file:list',
    'tool:ms-todo',
    'auth:ms-todo',
    'engine:codex',
    'auth:codex',
  ];
  const { code } = execution.createEnrollment({ capabilities: caps, botIds: [a.id] });
  const worker = execution.enroll({ code, name: 'Configured fixture worker' });
  const socket = new EventEmitter() as FakeSocket;
  socket.readyState = 1;
  socket.messages = [];
  socket.send = (text) => socket.messages.push(JSON.parse(text));
  socket.close = () => {
    socket.readyState = 3;
  };
  execution.attach(worker.workerId, socket);
  execution.receive(
    worker.workerId,
    fake<WorkerMessage>({ type: 'hello', version: 1, inventory: { capabilities: caps } }),
  );
  t.after(async () => {
    await todos.close();
    execution.close();
    await cloud.close();
    store.close();
  });
  const review = (input: Parameters<AccessReviews['prepare']>[0], chatId = 'b') =>
    policy.request({
      chatId,
      requestKey: `review-${policy.revision}-${policy.cards().length}`,
      payload: access.prepare(input, chatId) as CardPayload,
      deadline: Date.now() + 60000,
    });
  const approve = (card: { id: string; fingerprint: string }) =>
    policy.decideCard({ id: card.id, fingerprint: card.fingerprint, decision: 'allow' });
  const complete = (job: Job, output: string) =>
    execution.receive(
      job.workerId!,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: job.id,
        generation: job.generation,
        status: 'completed',
        result: { output, exitCode: 0 },
      }),
    );
  return {
    store,
    a,
    b,
    execution,
    policy,
    cloud,
    access,
    todos,
    worker,
    socket,
    review,
    approve,
    complete,
    allocations: () => allocations,
  };
}

test('human administrative review grants only an existing typed workspace/action, not native or cross-workspace authority', (t) => {
  const f = fixture(t);
  const input = {
    kind: 'worker_file',
    workerId: f.worker.workerId,
    workspaceId: 'scratch',
    action: 'read',
  };
  const old = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'note' },
    { botId: f.b.id, chatId: 'b', requestId: 'old' },
  );
  assert.equal(old.status, 'waiting_worker');
  const card = f.review(input);
  assert.equal(f.access.status().fileGrants.length, 0);
  assert.throws(() =>
    f.policy.decideCard({ id: card.id, fingerprint: 'forged', decision: 'allow' }),
  );
  f.approve(card);
  assert.equal(
    f.execution.job(old.id)!.status,
    'cancelled',
    'new capability cannot retroactively activate old queued work',
  );
  assert.equal(f.access.status().fileGrants.length, 1);
  const read = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'note' },
    { botId: f.b.id, chatId: 'b', requestId: 'new' },
  );
  assert.equal(read.status, 'running');
  f.complete(read, 'fixture');
  f.approve(f.review({ ...input, workspaceId: 'other', action: 'write' }));
  f.policy.save({
    rule: {
      scope: 'global',
      botId: f.b.id,
      action: 'file_write',
      workspaceId: 'scratch',
      path: 'note',
      decision: 'allow',
    },
    expectedRevision: f.policy.revision,
  });
  const write = f.execution.submit(
    { kind: 'file', action: 'write', workspaceId: 'scratch', path: 'note', data: 'eA==' },
    { botId: f.b.id, chatId: 'b', requestId: 'cross-product' },
  );
  assert.equal(
    write.status,
    'waiting_worker',
    'read scratch + write other must not become write scratch',
  );
  const native = f.execution.submit(
    { kind: 'agent', engine: 'codex', workspaceId: 'scratch', prompt: 'No native grant' },
    { botId: f.b.id, chatId: 'b', requestId: 'no-native' },
  );
  assert.equal(native.status, 'waiting_worker');
  assert.deepEqual(
    f.execution.workers()[0]!.botIds,
    [f.a.id],
    'legacy identities/host grants are unchanged',
  );
});

test('grant cancellation scans authoritative active work beyond 100 completed history rows and respects exact scope/worker overrides', (t) => {
  const f = fixture(t);
  const old = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'old' },
    { botId: f.b.id, chatId: 'b', requestId: 'old-hidden' },
  );
  const otherWorkspace = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'other', path: 'old' },
    { botId: f.b.id, chatId: 'b', requestId: 'other-workspace' },
  );
  const otherAction = f.execution.submit(
    { kind: 'file', action: 'list', workspaceId: 'scratch', path: '.' },
    { botId: f.b.id, chatId: 'b', requestId: 'other-action' },
  );
  const caps = ['workspace:scratch', 'file:read'];
  const { code } = f.execution.createEnrollment({ capabilities: caps, botIds: [f.a.id] });
  const otherWorker = f.execution.enroll({ code, name: 'Other configured worker' });
  const socket = new EventEmitter() as FakeSocket;
  socket.readyState = 1;
  socket.send = () => {};
  socket.close = () => {};
  f.execution.attach(otherWorker.workerId, socket);
  f.execution.receive(
    otherWorker.workerId,
    fake<WorkerMessage>({ type: 'hello', inventory: { capabilities: caps } }),
  );
  const pinned = f.execution.submit(
    {
      kind: 'file',
      action: 'read',
      workspaceId: 'scratch',
      path: 'pinned',
      workerId: otherWorker.workerId,
    },
    { botId: f.b.id, chatId: 'b', requestId: 'pinned-other-worker' },
  );
  const outsider = f.store.createBot({
    name: 'Outside',
    instructions: 'Outside',
    provider: 'fixture',
    model: 'fixture',
  });
  f.store.addChat('outside', outsider.id, 'Outside');
  const otherBot = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'old' },
    { botId: outsider.id, chatId: 'outside', requestId: 'other-bot' },
  );
  for (let i = 0; i < 105; i++) {
    const history = f.execution.submit(
      { kind: 'file', action: 'read', workspaceId: 'scratch', path: `history-${i}` },
      { botId: f.a.id, chatId: 'a', requestId: `history-${i}` },
    );
    f.complete(history, 'retained history');
  }
  assert.equal(f.execution.job(old.id)!.status, 'waiting_worker');
  assert.equal(
    f.execution.jobs().some((job) => job.id === old.id),
    false,
  );
  f.store.db.prepare("UPDATE execution_jobs SET principals='[]' WHERE id=?").run(old.id);
  assert.ok(f.execution.activeJobs().some((job) => job.id === old.id));
  f.approve(
    f.review({
      kind: 'worker_file',
      workerId: f.worker.workerId,
      workspaceId: 'scratch',
      action: 'read',
    }),
  );
  assert.equal(f.execution.job(old.id)!.status, 'cancelled');
  for (const unrelated of [otherWorkspace, otherAction, pinned, otherBot])
    assert.equal(f.execution.job(unrelated.id)!.status, 'waiting_worker');
  assert.equal(
    f.store.db.prepare("SELECT COUNT(*) AS n FROM execution_jobs WHERE status='completed'").get()!
      .n,
    105,
  );
  const fresh = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'fresh' },
    { botId: f.b.id, chatId: 'b', requestId: 'fresh-granted' },
  );
  assert.equal(fresh.status, 'running');
  f.complete(fresh, 'fresh');
  f.approve(
    f.review({
      kind: 'worker_file',
      workerId: otherWorker.workerId,
      workspaceId: 'scratch',
      action: 'read',
    }),
  );
  assert.equal(
    f.execution.job(pinned.id)!.status,
    'cancelled',
    'a later matching worker grant still cannot consent to old pinned work',
  );
});

test('current inventory, policy Deny, revocation, Stop and stale exact decisions fence administrative grants', (t) => {
  const f = fixture(t);
  const input = {
    kind: 'worker_file',
    workerId: f.worker.workerId,
    workspaceId: 'scratch',
    action: 'read',
  };
  assert.equal(
    f.access.prepare({ ...input, workspaceId: '/invented/host/path' }, 'b').status,
    'unsupported',
  );
  const first = f.review(input);
  f.policy.cancelChat('b');
  assert.throws(() => f.approve(first), /stale/);
  const second = f.review(input);
  f.execution.receive(
    f.worker.workerId,
    fake<WorkerMessage>({ type: 'heartbeat', inventory: { capabilities: ['workspace:scratch'] } }),
  );
  assert.throws(() => f.approve(second), /advertise/);
  assert.equal(f.access.status().fileGrants.length, 0);
  f.execution.receive(
    f.worker.workerId,
    fake<WorkerMessage>({
      type: 'heartbeat',
      inventory: { capabilities: ['workspace:scratch', 'file:read'] },
    }),
  );
  f.approve(second);
  const read = f.execution.submit(
    { kind: 'file', action: 'read', workspaceId: 'scratch', path: 'note' },
    { botId: f.b.id, chatId: 'b', requestId: 'active' },
  );
  f.access.revoke({
    workerId: f.worker.workerId,
    botId: f.b.id,
    workspaceId: 'scratch',
    action: 'read',
    expectedRevision: f.policy.revision,
  });
  assert.equal(f.execution.job(read.id)!.status, 'cancelling');
  assert.match(f.execution.job(read.id)!.reason, /uncertain/);
  f.policy.save({
    rule: {
      scope: 'global',
      action: 'file_read',
      workspaceId: 'scratch',
      pathPrefix: '.',
      decision: 'deny',
    },
    expectedRevision: f.policy.revision,
  });
  assert.throws(() => f.access.prepare(input, 'b'), /Deny/);
});

test('cloud budget changes are human-only, cumulative, bounded by configured ceiling and never allocate/enable cloud', (t) => {
  const f = fixture(t, { cloudEnabled: true });
  const lower = f.review({ kind: 'cloud_budget', minutes: 20 });
  f.approve(lower);
  assert.equal(f.cloud.manager.budgetMs, 20 * 60000);
  f.cloud.manager.data.spentMs = 5 * 60000;
  const increase = f.review({ kind: 'cloud_budget', minutes: 40 });
  assert.equal(f.cloud.manager.budgetMs, 20 * 60000);
  f.approve(increase);
  assert.equal(f.cloud.manager.budgetMs, 40 * 60000);
  assert.equal(f.cloud.manager.data.spentMs, 5 * 60000);
  assert.equal(f.access.prepare({ kind: 'cloud_budget', minutes: 101 }, 'b').status, 'unsupported');
  assert.equal(f.allocations(), 0);
  f.cloud.manager.data.spentMs = 7 * 60000;
  assert.equal(f.approve(increase)!.status, 'applied');
  assert.equal(f.cloud.manager.budgetMs, 40 * 60000);
  assert.equal(f.cloud.manager.data.spentMs, 7 * 60000);
  assert.equal(f.allocations(), 0);
});

test(
  'ms_todo Ask resumes validated initial-cache/sync/reread with three exact jobs, not raw job success or repeat dispatch',
  { timeout: 5000 },
  async (t) => {
    const f = fixture(t);
    f.policy.save({
      rule: {
        scope: 'global',
        action: 'command',
        workspaceId: 'personal',
        resource: 'ms-todo',
        decision: 'ask',
      },
      expectedRevision: 0,
    });
    const run = f.store.beginRun('a', 'todo')!;
    const operation = (await f.todos.start(
      { action: 'tasks', limit: 5 },
      f.store.chat('a'),
      'task',
      run,
    ))!;
    assert.equal(operation.status, 'pending');
    assert.equal(operation.result, null);
    const outputs = [
      '{"sync":{"state":"initial"},"items":[]}',
      '{}',
      '{"schema_version":1,"sync":{"state":"fresh"},"items":[{"id":"task","title":"Actual task","body":{"content":"Do not expose list-body notes"}}]}',
    ];
    for (const output of outputs) {
      const op = f.todos.get(operation.id)!;
      const card = f.policy.cards('a').find((card) => card.status === 'pending')!;
      f.approve(card);
      const job = f.execution.job(op.waitingJob)!;
      assert.equal(job.status, 'running');
      f.complete(job, output);
      await f.todos.tick();
    }
    const final = f.todos.get(operation.id)!;
    assert.equal(final.status, 'completed');
    assert.equal((final.result as Items).access, 'read-only');
    assert.equal((final.result as Items).items![0]!.title, 'Actual task');
    assert.equal((final.result as Items).items![0]!.notes, undefined);
    assert.equal(final.deadline, run.deadline);
    assert.equal(final.rootRunId, run.rootRunId);
    const starts = f.socket.messages.filter((message) => message.type === 'execute');
    assert.equal(starts.length, 3);
    assert.equal(new Set(starts.map((message) => message.job.id)).size, 3);
    assert.ok(starts[1]!.job.args.includes('sync'));
    await f.todos.resume(operation.id);
    assert.equal(f.socket.messages.filter((message) => message.type === 'execute').length, 3);
  },
);

test(
  'deferred To Do context survives restart and checks current lineage/policy before any approved nested dispatch',
  { timeout: 3000 },
  async (t) => {
    const f = fixture(t);
    f.policy.save({
      rule: {
        scope: 'global',
        action: 'command',
        workspaceId: 'personal',
        resource: 'ms-todo',
        decision: 'ask',
      },
      expectedRevision: 0,
    });
    f.store.addChat('child', f.b.id, 'Child', 'a');
    const run = f.store.beginRun('child', 'deferred')!;
    const op = (await f.todos.start({ action: 'tasks' }, f.store.chat('child'), 'deferred', run))!;
    const card = f.policy.cards('child')[0]!;
    assert.equal(op.status, 'pending');
    assert.deepEqual(JSON.parse(op.principals), [f.a.id, f.b.id]);
    await f.todos.close();
    f.policy.changed = () => {};
    f.store.db.prepare('DELETE FROM execution_todo_jobs WHERE operationId=?').run(op.id);
    f.store.db.prepare("UPDATE todo_operations SET principals='[]' WHERE id=?").run(op.id);
    f.policy.save({
      rule: {
        scope: 'bot',
        botId: f.a.id,
        action: 'inspect',
        resource: 'ms_todo',
        decision: 'deny',
      },
      expectedRevision: f.policy.revision,
    });
    const restarted = new TodoOperations(f.store, f.execution);
    t.after(() => restarted.close());
    assert.deepEqual(JSON.parse(restarted.get(op.id)!.principals), [f.a.id, f.b.id]);
    const result = (await restarted.resume(op.id))!;
    assert.equal(result.status, 'cancelled');
    assert.equal(result.result!.items, undefined);
    assert.equal(f.execution.job(op.waitingJob)!.status, 'cancelled');
    assert.throws(() => f.approve(card), /stale/);
    assert.equal(result.rootRunId, run.rootRunId);
    assert.equal(result.deadline, run.deadline);
    await restarted.tick();
    assert.equal(
      f.socket.messages.some((message) => message.type === 'execute'),
      false,
    );
    await restarted.close();
  },
);

test(
  'Stop cancels bound deferred jobs and completed results are revalidated before later release',
  { timeout: 3000 },
  async (t) => {
    const f = fixture(t);
    f.policy.save({
      rule: {
        scope: 'global',
        action: 'command',
        workspaceId: 'personal',
        resource: 'ms-todo',
        decision: 'ask',
      },
      expectedRevision: 0,
    });
    const op = (await f.todos.start(
      { action: 'tasks' },
      f.store.chat('a'),
      'stop',
      f.store.beginRun('a', 'stop')!,
    ))!;
    f.todos.cancelChat('a');
    assert.equal(f.execution.job(op.waitingJob)!.status, 'cancelled');
    assert.equal((await f.todos.resume(op.id))!.status, 'cancelled');
    const copy = f.store.db.prepare('SELECT * FROM todo_operations WHERE id=?').get(op.id) as {
      input: string;
      rootRunId: string;
      deadline: number;
      principals: string;
    };
    f.store.db
      .prepare(
        "INSERT INTO todo_operations(id,requestKey,chatId,botId,input,rootRunId,deadline,status,waitingJob,result,principals) VALUES (?,?,?,?,?,?,?,'completed',NULL,?,?)",
      )
      .run(
        'completed-release',
        'completed-release',
        'a',
        f.a.id,
        copy.input,
        copy.rootRunId,
        copy.deadline,
        '{"items":[{"title":"WITHHELD_AFTER_DENY"}]}',
        copy.principals,
      );
    f.policy.save({
      rule: {
        scope: 'bot',
        botId: f.a.id,
        action: 'inspect',
        resource: 'ms_todo',
        decision: 'deny',
      },
      expectedRevision: f.policy.revision,
    });
    const released = f.todos.release('completed-release')!;
    assert.equal(released.status, 'cancelled');
    assert.doesNotMatch(JSON.stringify(released.result), /WITHHELD_AFTER_DENY/);
  },
);
