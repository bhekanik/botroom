import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { household } from '../support/arrival-household.ts';
import { fake } from '../support/fake.ts';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

type Household = Awaited<ReturnType<typeof household>>;
type Sent = { type: string; generation: number; job: { id: string; input: Record<string, any> } };

const INDEXED = 'indexed@example.test';

function pair(
  h: Household,
  capabilities: string[],
  inventory: Record<string, unknown>,
  answer: (job: Sent['job']) => { output: string; exitCode: number } | null,
) {
  const execution = h.runtime.execution;
  const { code } = execution.createEnrollment({
    account: 'owner',
    capabilities,
    botIds: [h.bot.id],
    access: 'off',
  });
  const worker = execution.enroll({ code, name: 'Paired Mac' });
  const jobs: Record<string, any>[] = [];
  const socket = new EventEmitter() as EventEmitter & WorkerSocket;
  socket.readyState = 1;
  socket.close = () => {
    socket.readyState = 3;
    socket.emit('close');
  };
  socket.send = (text) => {
    const message = JSON.parse(text) as Sent;
    if (message.type !== 'execute') return;
    jobs.push(message.job.input ?? message.job);
    const result = answer(message.job);
    if (!result) return;
    queueMicrotask(() =>
      execution.receive(
        worker.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: message.job.id,
          generation: message.generation,
          status: result.exitCode ? 'failed' : 'completed',
          result,
        }),
      ),
    );
  };
  execution.attach(worker.workerId, socket);
  execution.receive(
    worker.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities,
        platform: 'test',
        resources: { freeMemory: 1, cpuLoad: 0 },
        ...inventory,
      },
    }),
  );
  return { jobs, socket };
}

function indexedMailbox(h: Household) {
  const inbox: { id: string; subject: string }[] = [];
  const state = { failing: false };
  const mac = pair(h, ['tool:mxr'], { connectors: { mxr: { accounts: [INDEXED] } } }, () =>
    state.failing
      ? { output: '', exitCode: 1 }
      : {
          exitCode: 0,
          output: JSON.stringify({
            results: inbox.map(({ id, subject }) => ({
              message_id: id,
              subject,
              from: 'sender@example.test',
              date: '2030-01-01T10:00:00Z',
            })),
            paging: { has_more: false },
          }),
        },
  );
  const account = h.runtime.mail
    .accounts('owner', {
      botIds: [h.bot.id],
      chatId: h.desk.id,
      taskId: 'find',
      active: () => true,
    })
    .accounts.find((row) => row.email === INDEXED)!;
  const spec = (query?: Record<string, string>) => ({
    type: 'arrival_watch',
    source: {
      tool: 'mail_search',
      args: { accountId: account.accountId, ...(query ? { query } : {}) },
    },
    label: INDEXED,
    everyMinutes: 1,
  });
  return { inbox, state, mac, spec };
}

test('an indexed-only mailbox is watched through its paired computer: one inbox query, a baseline, then one wake', async (t) => {
  const h = await household(t);
  const box = indexedMailbox(h);
  box.inbox.push({ id: randomUUID(), subject: 'Old' });
  const schedule = h.approve(box.spec({ from: 'officer@westbridge.example' }));
  await h.tick(1);
  assert.equal(h.calls.length, 0, 'the first read is the baseline');
  assert.equal(box.mac.jobs.length, 1);
  assert.equal(box.mac.jobs[0]!.params.query, 'label:inbox from:"officer@westbridge.example"');
  await h.tick(1);
  assert.equal(box.mac.jobs.length, 2, 'each check is its own job');
  assert.equal(h.calls.length, 0);
  box.inbox.push({ id: randomUUID(), subject: 'New' });
  await h.tick(1);
  assert.equal(h.calls.length, 1);
  await h.tick(1);
  assert.equal(h.calls.length, 1, 'the same arrival does not wake twice');
  assert.equal(
    h.broker.executed('GOOGLESUPER_FETCH_EMAILS').length,
    0,
    'current Gmail was never read',
  );
  assert.equal(h.source(schedule.id)!.failures, 0);
});

test('an offline computer or a failed indexed read is a failed check that backs off and never wakes', async (t) => {
  const h = await household(t);
  const box = indexedMailbox(h);
  const schedule = h.approve(box.spec());
  await h.tick(1);
  box.inbox.push({ id: randomUUID(), subject: 'Waiting' });
  box.state.failing = true;
  await h.tick(1);
  assert.equal(h.source(schedule.id)!.failures, 1, 'a failed job is a failed check');
  assert.equal(h.calls.length, 0);
  assert.ok(Number(h.source(schedule.id)!.nextCheck) - h.clock.now >= 15 * 60_000 - 1);
  box.state.failing = false;
  box.mac.socket.close();
  const before = box.mac.jobs.length;
  await h.tick(15);
  assert.equal(h.source(schedule.id)!.failures, 2, 'an offline computer is a failed check');
  assert.equal(box.mac.jobs.length, before, 'no job is queued for an offline computer');
  assert.equal(h.calls.length, 0, 'an unreachable inbox is never an empty inbox or a wake');
});

function todoList(h: Household) {
  const tasks: { id: string; title: string }[] = [];
  const mac = pair(h, ['workspace:personal', 'tool:ms-todo', 'auth:ms-todo'], {}, () => ({
    exitCode: 0,
    output: JSON.stringify({ schema_version: 1, sync: { state: 'fresh' }, items: tasks }),
  }));
  const spec = {
    type: 'arrival_watch',
    source: { tool: 'ms_todo', args: { list: 'Groceries' } },
    label: 'Groceries',
    everyMinutes: 5,
  };
  return { tasks, mac, spec };
}

test('a new Microsoft To Do task wakes the bot once, and an offline computer is a failed check', async (t) => {
  const h = await household(t);
  const todo = todoList(h);
  todo.tasks.push({ id: 'task-1', title: 'Milk' });
  const schedule = h.approve(todo.spec);
  await h.tick(1);
  assert.equal(h.calls.length, 0, 'the first read is the baseline');
  assert.ok(todo.mac.jobs[0]!.args.includes('--list=Groceries'));
  assert.equal(todo.mac.jobs[0]!.command, 'ms-todo');
  todo.tasks.push({ id: 'task-2', title: 'Eggs' });
  await h.tick(5);
  assert.equal(h.calls.length, 1);
  assert.ok(!h.calls[0]!.includes('Eggs'), 'no task title is handed to the wake');
  await h.tick(5);
  assert.equal(h.calls.length, 1, 'the same task does not wake twice');
  todo.mac.socket.close();
  todo.tasks.push({ id: 'task-3', title: 'Bread' });
  await h.tick(5);
  assert.equal(h.source(schedule.id)!.failures, 1);
  assert.equal(h.calls.length, 1, 'an unreachable list never wakes');
});

test('a To Do watch cannot start without an online computer that has ms-todo', async (t) => {
  const h = await household(t);
  assert.throws(
    () =>
      h.approve({
        type: 'arrival_watch',
        source: { tool: 'ms_todo', args: {} },
        label: 'your Microsoft To Do',
        everyMinutes: 5,
      }),
    /Pair a computer with Microsoft To Do/,
  );
});
