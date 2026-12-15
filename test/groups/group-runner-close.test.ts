import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createGroupRunner } from '../../server/groups/group-runner.ts';
import { Groups } from '../../server/groups/groups.ts';
import { Store } from '../../server/store/store.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { GroupRunnerOptions } from '../../server/groups/index.ts';

type Release = (value?: unknown) => void;
const held = () => {
  let release!: Release, entered!: Release;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const wait = async () => {
    entered();
    await gate;
  };
  return { started, wait, release };
};

function fixture(
  t: TestContext,
  { submit = async () => {}, monitor = async () => null }: Partial<GroupRunnerOptions> = {},
) {
  const store = new Store(':memory:');
  const groups = new Groups(store);
  const bot = store.createBot({
    name: 'Chef',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat-1', bot.id, 'Group');
  groups.create({
    id: 'g1',
    name: 'Trip',
    actor: 'owner',
    people: ['account:naledi'],
    bots: [bot.id],
    persistent: true,
    actionId: 'create',
  });
  groups.setBackingChat('g1', bot.id, 'chat-1');
  const runner = createGroupRunner(
    fake<GroupRunnerOptions>({
      store,
      groups,
      privacy: {},
      requesters: {},
      submit,
      createChat: async () => ({ id: 'chat-1' }),
      stopTree: async () => {},
      monitor,
      publish: () => {},
    }),
  );
  const late: unknown[] = [];
  const onLate = (error: unknown) => late.push(error);
  process.on('unhandledRejection', onLate);
  t.after(() => {
    process.off('unhandledRejection', onLate);
    if (store.db.isOpen) store.close();
  });
  let n = 0;
  const ask = () =>
    groups.addRequest({
      groupId: 'g1',
      author: 'account:naledi',
      body: 'Plan dinner',
      addressed: [bot.id],
      requestedAddressed: [bot.id],
      requestId: `ask-${++n}`,
      replyTo: null,
      quote: null,
    }).message.id;
  const queue = () =>
    store.db
      .prepare('SELECT status FROM group_queue ORDER BY id')
      .all()
      .map((row) => row.status);
  const windows = () =>
    store.db
      .prepare('SELECT w.shownJson FROM group_windows w JOIN group_queue q ON q.id=w.queueId')
      .all()
      .map((row) => JSON.parse(row.shownJson as string) as string[]);
  return { store, runner, late, ask, queue, windows };
}

test('close waits for a run change still being noted, and a run change after close starts no delivery', async (t) => {
  const reading = held();
  const { store, runner, late, ask, queue } = fixture(t, {
    monitor: async () => {
      await reading.wait();
      return null;
    },
  });
  store.finishRun(store.beginRun('chat-1', 'run')!.id, 'completed');
  runner.onRunChange('chat-1');
  await reading.started;
  let closed = false;
  const closing = runner.close().then(() => {
    closed = true;
  });
  await tick();
  assert.equal(closed, false, 'the run change is still reading the conversation');
  reading.release();
  await closing;
  ask();
  runner.onRunChange('chat-1');
  assert.deepEqual(queue(), ['queued'], 'nothing is delivered once closing began');
  store.close();
  await tick();
  await tick();
  assert.deepEqual(late, [], 'neither run change left a drain that reads the closed store');
});

test('close waits for a delivery already in progress before the store may close', async (t) => {
  const sending = held();
  const { store, runner, late, ask, queue, windows } = fixture(t, { submit: sending.wait });
  const first = ask();
  const draining = runner.drain('g1');
  await sending.started;
  ask();
  let closed = false;
  const closing = runner.close().then(() => {
    closed = true;
  });
  await tick();
  await tick();
  assert.equal(closed, false, 'close is still waiting for the delivery');
  assert.deepEqual(queue(), ['delivering', 'queued']);
  sending.release();
  await closing;
  assert.deepEqual(queue(), ['delivered', 'queued'], 'the delivery that began is recorded');
  assert.deepEqual(windows(), [[`m${first}`]], 'with the window it was sent');
  await runner.drain('g1');
  assert.deepEqual(queue(), ['delivered', 'queued'], 'a drain after close does nothing');
  store.close();
  await draining;
  await tick();
  assert.deepEqual(late, []);
});
