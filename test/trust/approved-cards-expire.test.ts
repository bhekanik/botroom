import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { CoordinatorMessage, Job, WorkerMessage } from '../../server/execution/index.ts';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class Socket extends EventEmitter {
  readyState = 1;
  messages: CoordinatorMessage[] = [];
  send(message: string) {
    this.messages.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function coordinator(t: TestContext, maxJobMs = 150, approvalWindowMs = 150) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Chat');
  const execution = new Execution(store.db, { maxJobMs });
  const policy = new Policy(store, { changed: () => execution.tick(), approvalWindowMs });
  execution.policy = policy;
  policy.computers = execution.access;
  t.after(() => {
    execution.close();
    store.close();
  });
  const { code } = execution.createEnrollment({
    capabilities: ['workspace:scratch'],
    botIds: ['*'],
    access: 'ask',
  });
  const mac = execution.enroll({ code, name: 'Mac' });
  const socket = new Socket();
  execution.attach(mac.workerId, socket);
  execution.receive(
    mac.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['workspace:scratch', 'exec:general'],
        platform: 'darwin',
        resources: { freeMemory: 1, cpuLoad: 0 },
      },
    }),
  );
  let n = 0;
  const shell = (command: string) =>
    execution.submit(
      { kind: 'shell', command, workerId: mac.workerId },
      { botId: bot.id, chatId: 'chat', requestId: `run-${++n}` },
    );
  const card = (job: Job) => policy.cards('chat').find((c) => c.payload.jobId === job.id)!;
  const allow = (job: Job) => {
    const c = card(job);
    policy.decideCard({ id: c.id, fingerprint: c.fingerprint, decision: 'allow' });
    execution.tick();
  };
  const executes = () =>
    socket.messages.filter(
      (m): m is Extract<CoordinatorMessage, { type: 'execute' }> => m.type === 'execute',
    );
  return { store, execution, policy, mac, socket, shell, card, allow, executes };
}

test('approve, dispatch, deadline passes, sweep: the card stays applied', async (t) => {
  const h = coordinator(t);
  const job = h.shell('gog auth list');
  assert.equal(h.execution.job(job.id)!.status, 'waiting_approval');
  h.allow(job);
  assert.equal(h.executes().length, 1, 'the approved command was dispatched');
  assert.equal(h.card(job).status, 'applied', 'dispatch spends the approval');
  h.execution.tick();
  assert.equal(h.execution.job(job.id)!.status, 'running');
  h.execution.receive(
    h.mac.workerId,
    fake<WorkerMessage>({
      type: 'complete',
      jobId: job.id,
      generation: 1,
      status: 'completed',
      result: { exitCode: 0 },
    }),
  );
  await delay(200);
  h.execution.tick();
  assert.equal(h.card(job).status, 'applied');
  assert.equal(h.policy.outcome(h.card(job).id)!.decision, 'allow');
  assert.deepEqual(
    h.execution.access
      .audit('owner')
      .filter((r) => r.jobId === job.id)
      .map((r) => r.decision)
      .reverse(),
    ['asked', 'approved', 'completed'],
  );
});

test('an approval card outlives the turn that raised it, and the job waits with it', async (t) => {
  const h = coordinator(t, 150, 800);
  const job = h.shell('gog auth list');
  const card = h.card(job);
  assert.equal(card.status, 'pending');
  assert.ok(
    card.deadline - Date.now() > 600,
    'the card carries the approval window, not the job window',
  );
  assert.ok(
    h.execution.job(job.id)!.deadline >= card.deadline,
    'the queued job is kept alive for the same window',
  );
  await delay(250);
  assert.equal(
    h.card(job).status,
    'pending',
    'still waiting after the job window alone would have expired',
  );
  assert.equal(h.execution.job(job.id)!.status, 'waiting_approval');
  h.allow(job);
  assert.equal(h.executes().length, 1, 'approving inside the window still dispatches');
  assert.ok(h.executes()[0]!.job.deadline - Date.now() <= 200);
  assert.equal(h.execution.job(job.id)!.deadline, h.executes()[0]!.job.deadline);
});

test('an expired approval is a denial on the record: the card, the job and its reason, with no second channel', async (t) => {
  const h = coordinator(t, 150, 200);
  const job = h.shell('gog drive search x');
  await delay(320);
  h.execution.tick();
  assert.equal(h.card(job).status, 'expired', 'the card in the chat reads "Timed out, not run"');
  assert.equal(h.execution.job(job.id)!.status, 'cancelled');
  assert.match(h.execution.job(job.id)!.reason, /approval timed out, so the command was denied/);
  assert.equal(h.executes().length, 0);
  assert.equal(h.store.activity().filter((row) => row.kind === 'approval').length, 0);
});

test('an approved card whose job was never dispatched still expires', async (t) => {
  const h = coordinator(t);
  const job = h.shell('gog auth list');
  h.socket.close();
  h.allow(job);
  assert.equal(h.executes().length, 0);
  assert.equal(h.card(job).status, 'approved');
  await delay(200);
  assert.equal(h.card(job).status, 'expired');
});

test('a rule change fences a running command whose approval was already spent', (t) => {
  const h = coordinator(t, 60_000);
  const job = h.shell('sleep 100');
  h.allow(job);
  assert.equal(h.card(job).status, 'applied');
  h.policy.save({
    rule: { scope: 'global', action: 'computer_run', decision: 'ask', program: 'git' },
    expectedRevision: h.policy.revision,
  });
  h.execution.tick();
  assert.equal(
    h.execution.job(job.id)!.status,
    'cancelling',
    'as an unspent approval is invalidated by a rule change',
  );
  assert.equal(h.card(job).status, 'applied', 'the record still says the owner allowed it');
});
