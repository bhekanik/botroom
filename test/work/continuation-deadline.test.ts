import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Continuations } from '../../server/work/continuations.ts';
import type { TestContext } from 'node:test';
import type { RunRow } from '../../server/store/rows.ts';

type Submitted = Parameters<ConstructorParameters<typeof Continuations>[2]['submit']>;
type Fixture = { store: Store; root: RunRow; c: Continuations };
type Job = {
  id: string;
  chatId: string;
  requester: string;
  status: string;
  input: { kind: string; engine: string; workspaceId: string };
  result: { output: string; exitCode: number };
  reason: string;
  outside?: boolean;
};

function fixture(
  t: TestContext,
  {
    busy = async () => false,
    isTask = () => false,
  }: {
    busy?: (f: Fixture) => boolean | Promise<boolean>;
    isTask?: () => boolean;
  } = {},
) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Deadline fixture',
    instructions: 'Synthetic only.',
    provider: 'fixture',
    model: 'fixture',
  });
  const chatId = 'synthetic-chat';
  store.db
    .prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?)')
    .run(chatId, bot.id, 'Synthetic', null, chatId, '[]', new Date().toISOString());
  const root = store.beginRun(chatId, 'original-owner-request')!;
  store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() + 30000, root.id);
  root.deadline = store.latestRun(chatId)!.deadline;
  store.finishRun(root.id, 'completed');
  const job: Job = {
    id: 'synthetic-job',
    chatId,
    requester: 'owner',
    status: 'completed',
    input: { kind: 'agent', engine: 'fixture', workspaceId: 'synthetic' },
    result: { output: 'Completed once', exitCode: 0 },
    reason: '',
  };
  const calls: Submitted[] = [];
  const c = new Continuations(
    store,
    {
      job: () => job,
      broughtOutsideContent: (candidate: Job | null | undefined) => candidate?.outside === true,
    },
    {
      busy: () => busy({ store, root, c }),
      isTask,
      submit: async (...args) => {
        calls.push(args);
      },
    },
  );
  clearInterval(c.timer);
  t.after(async () => {
    await c.close();
    store.close();
  });
  const watch = () => {
    c.watch(job, root);
    c.defer({ ...job, status: 'waiting_approval' });
  };
  return {
    store,
    root,
    job,
    c,
    calls,
    watch,
    row: () =>
      store.db.prepare('SELECT * FROM native_continuations WHERE jobId=?').get(job.id) as {
        status: string;
        deadline: number | null;
      },
  };
}

test('Stop across busy starts no turn: the stopped task is kept to be told, not delivered', async (t) => {
  const f = fixture(t, {
    busy: ({ c }) => {
      c.cancelChat('synthetic-chat');
      return false;
    },
  });
  f.watch();
  await f.c.tick();
  assert.equal(f.calls.length, 0);
  assert.equal(f.row().status, 'late');
  await f.c.tick();
  assert.equal(f.calls.length, 0, 'a later tick does not pick it up either');
});

test('exact expiry boundary, cancelled root, missing root and malformed deadline all deny execution', async (t) => {
  for (const mode of ['exact-boundary', 'cancelled-root', 'missing-root', 'malformed-deadline'])
    await t.test(mode, async (t) => {
      const f = fixture(t);
      if (mode === 'missing-root') {
        f.c.watch(f.job, { rootRunId: 'missing-root' });
        f.c.defer({ ...f.job, status: 'waiting_approval' });
      } else f.watch();
      if (mode === 'cancelled-root')
        f.store.db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(f.root.id);
      if (mode === 'malformed-deadline')
        f.store.db
          .prepare("UPDATE native_continuations SET deadline='not-a-deadline' WHERE jobId=?")
          .run(f.job.id);
      const now = Date.now;
      try {
        if (mode === 'exact-boundary') Date.now = () => f.root.deadline;
        await f.c.tick();
      } finally {
        Date.now = now;
      }
      assert.equal(f.calls.length, 0);
      assert.equal(f.row().status, 'late');
    });
});

test('a result that settled after its request ended is told once, to its requester’s next request, as data', async (t) => {
  const f = fixture(t);
  f.store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, f.root.id);
  f.watch();
  await f.c.tick();
  assert.equal(f.row().status, 'late');
  assert.deepEqual(
    f.c.lateResults(f.job.chatId, 'next-request', 'someone-else'),
    [],
    'another person in a shared chat is not told',
  );
  const told = f.c.lateResults(f.job.chatId, 'next-request', 'owner');
  assert.equal(told.length, 1);
  assert.match(told[0]!, /settled after its request ended \(completed\)/);
  assert.match(told[0]!, /Completed once/);
  assert.deepEqual(
    f.c.lateResults(f.job.chatId, 'next-request', 'owner'),
    told,
    'the same request keeps it across its rounds',
  );
  assert.deepEqual(
    f.c.lateResults(f.job.chatId, 'a-later-request', 'owner'),
    [],
    'and no later request is told again',
  );
  f.c.cancelChat(f.job.chatId);
  assert.equal(f.row().status, 'late');
});

test('a late result that read outside content marks the request it is told to, and stays out of the shared snapshot', async (t) => {
  const f = fixture(t);
  f.job.outside = true;
  f.store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, f.root.id);
  f.watch();
  await f.c.tick();
  assert.equal(f.c.lateResults(f.job.chatId, 'next-request', 'owner').length, 1);
  assert.ok(
    f.store.db.prepare('SELECT 1 FROM run_untrusted WHERE rootRunId=?').get('next-request'),
    'the reading request is marked untrusted',
  );
  assert.deepEqual(
    f.c.notifications(f.job.chatId),
    [],
    'a late result is never shown to other viewers as a notification',
  );
});

test('outside a task a result may continue only its own request, in its own chat, inside the original deadline', (t) => {
  const f = fixture(t);
  f.watch();
  f.store.db
    .prepare("UPDATE native_continuations SET status='submitting' WHERE jobId=?")
    .run(f.job.id);
  const original = { rootRunId: f.root.id, deadline: f.root.deadline };
  assert.doesNotThrow(() => f.c.assertNativeDelivery(f.job.id, f.job.chatId, original));
  for (const [chatId, parent] of [
    [f.job.chatId, { ...original, deadline: f.root.deadline + 60_000 }],
    [f.job.chatId, { rootRunId: f.root.id }],
    [f.job.chatId, { ...original, rootRunId: 'another-request' }],
    ['another-chat', original],
  ] as const)
    assert.throws(
      () => f.c.assertNativeDelivery(f.job.id, chatId, parent),
      /no longer eligible/,
      JSON.stringify([chatId, parent]),
    );
  f.store.db
    .prepare('UPDATE native_continuations SET deadline=deadline+60000 WHERE jobId=?')
    .run(f.job.id);
  assert.throws(
    () =>
      f.c.assertNativeDelivery(f.job.id, f.job.chatId, {
        ...original,
        deadline: f.root.deadline + 60_000,
      }),
    /no longer eligible/,
    'a stored deadline cannot be stretched either',
  );
});

test('in a task a result that settles after its slice ended starts the next slice on the same root, with no deadline of its old slice', async (t) => {
  const f = fixture(t, { isTask: () => true });
  f.store.db.prepare('UPDATE runs SET deadline=? WHERE rootRunId=?').run(Date.now() - 1, f.root.id);
  f.watch();
  await f.c.tick();
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0]![3], { rootRunId: f.root.id });
  assert.equal(f.row().status, 'delivered');
  f.store.db
    .prepare("UPDATE native_continuations SET status='submitting' WHERE jobId=?")
    .run(f.job.id);
  assert.doesNotThrow(() =>
    f.c.assertNativeDelivery(f.job.id, f.job.chatId, { rootRunId: f.root.id }),
  );
  f.c.cancelChat(f.job.chatId);
  assert.throws(
    () => f.c.assertNativeDelivery(f.job.id, f.job.chatId, { rootRunId: f.root.id }),
    /no longer eligible/,
    'Stop ends the task: its result is late',
  );
});
