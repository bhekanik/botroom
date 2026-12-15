import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import type { TestContext } from 'node:test';

const STATUSES = [
  'running',
  'completed',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
  'unsent',
];

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const bot = store.createBot({
    name: 'Slices',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  let n = 0;
  const changes: string[] = [];
  store.onRunChange = (chatId) => changes.push(chatId);
  const seed = (status: string, deadline = Date.now() + 600_000) => {
    const chatId = `chat-${++n}`;
    store.addChat(chatId, bot.id, 'Task');
    const id = `run-${n}`;
    store.db
      .prepare('INSERT INTO runs VALUES (?,?,?,?,?,?,?)')
      .run(id, chatId, `req-${n}`, id, deadline, status, Date.now());
    return { id, chatId };
  };
  const status = (id: string) =>
    store.db.prepare('SELECT status FROM runs WHERE id=?').get(id)!.status;
  return { store, seed, status, changes };
}

test('a slice finishes once: only a running slice takes the first outcome, a late one changes nothing, and no other ended slice is revived', (t) => {
  const { store, seed, status, changes } = fixture(t);
  for (const from of STATUSES)
    for (const to of ['completed', 'failed', 'cancelled', 'expired', 'interrupted', 'unsent']) {
      const { id } = seed(from);
      changes.length = 0;
      store.finishRun(id, to);
      assert.equal(status(id), from === 'running' ? to : from, `${from} then ${to}`);
      assert.equal(
        changes.length,
        from === 'running' ? 1 : 0,
        `${from} then ${to} notifies once or not at all`,
      );
    }
  for (const from of STATUSES) {
    const { id } = seed(from);
    store.finishSlice(id);
    assert.equal(
      status(id),
      ['running', 'expired'].includes(from) ? 'completed' : from,
      `${from} then finishSlice`,
    );
  }
});

test('the deadline expires only running slices that are past it', (t) => {
  const { store, seed, status } = fixture(t);
  const late = seed('running', Date.now() - 1),
    early = seed('running', Date.now() + 600_000);
  const done = seed('completed', Date.now() - 1),
    unsent = seed('unsent', Date.now() - 1);
  store.expireRuns();
  assert.deepEqual(
    [late, early, done, unsent].map((r) => status(r.id)),
    ['expired', 'running', 'completed', 'unsent'],
  );
  assert.equal(store.run(early.chatId)?.id, early.id);
  assert.equal(store.run(late.chatId), undefined);
});

test('overdue running slices read as expired by id without writing and cannot finish as completed', (t) => {
  const { store, seed, status } = fixture(t);
  const overdue = seed('running', Date.now() - 1);
  const changesBefore = (store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  assert.equal(store.runById(overdue.id)?.status, 'expired');
  assert.equal(
    (store.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n,
    changesBefore,
  );
  assert.equal(store.finishRun(overdue.id, 'completed'), 'ignored');
  assert.equal(status(overdue.id), 'running');
  assert.equal(store.finishRun(overdue.id, 'expired'), 'applied');
  assert.equal(status(overdue.id), 'expired');
});

test('a restart ends a running slice as expired or interrupted and leaves ended ones alone', (t) => {
  const { store, seed, status } = fixture(t);
  const past = seed('running', Date.now() - 1),
    orphan = seed('running'),
    live = seed('running'),
    done = seed('failed');
  store.reconcileRuns(new Set([live.chatId]));
  assert.deepEqual(
    [past, orphan, live, done].map((r) => status(r.id)),
    ['expired', 'interrupted', 'running', 'failed'],
  );
});

test('a chat runs one request at a time, and the same request id returns its run', (t) => {
  const { store } = fixture(t);
  const bot = store.bots()[0]!;
  store.addChat('chat', bot.id, 'Task');
  const second = store.beginRun('chat', 'two')!;
  assert.throws(() => store.beginRun('chat', 'three'), /already working/);
  assert.equal(
    store.beginRun('chat', 'two')!.id,
    second.id,
    'the same request id returns its slice',
  );
});

test('a child run under a parent whose deadline has passed is refused with a reason and leaves no row', (t) => {
  const { store, seed } = fixture(t);
  const parent = seed('running');
  const { chatId } = seed('completed');
  assert.throws(
    () => store.beginRun(chatId, 'late-child', { rootRunId: parent.id, deadline: Date.now() - 1 }),
    /run out of time/,
  );
  assert.equal(
    store.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get('late-child')!.n,
    0,
  );
  const deadline = Date.now() + 60_000;
  const child = store.beginRun(chatId, 'child', { rootRunId: parent.id, deadline })!;
  assert.deepEqual([child.rootRunId, child.deadline], [parent.id, deadline]);
});
