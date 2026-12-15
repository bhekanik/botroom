import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Continuations } from '../../server/work/continuations.ts';
import { WorkItems } from '../../server/work/work-items.ts';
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
  result: { output: string };
  reason: string;
};

const CHAT = 'lifecycle-chat';
function fixture(
  t: TestContext,
  {
    jobs = {},
    busy = async () => false,
    isTask = () => false,
    submit,
  }: {
    jobs?: Record<string, Job>;
    busy?: (f: Fixture) => boolean | Promise<boolean>;
    isTask?: () => boolean;
    submit?: (f: Fixture & { args: Submitted }) => unknown;
  } = {},
) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Lifecycle fixture',
    instructions: 'Synthetic only.',
    provider: 'fixture',
    model: 'fixture',
  });
  store.db
    .prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?)')
    .run(CHAT, bot.id, 'Synthetic', null, CHAT, '[]', new Date().toISOString());
  const root = store.beginRun(CHAT, 'original-request')!;
  store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() + 30000, root.id);
  root.deadline = store.latestRun(CHAT)!.deadline;
  store.finishRun(root.id, 'completed');
  const calls: Submitted[] = [];
  const c = new Continuations(
    store,
    { job: (id) => jobs[id] ?? null },
    {
      busy: () => busy({ store, root, c }),
      isTask,
      submit: async (...args) => {
        calls.push(args);
        await submit?.({ store, root, c, args });
      },
    },
  );
  clearInterval(c.timer);
  t.after(async () => {
    await c.close();
    store.close();
  });
  const native = (
    jobId: string,
    status: string,
    extra: { chatId?: string; content?: string | null; deadline?: number } = {},
  ) =>
    store.db
      .prepare(
        'INSERT INTO native_continuations(jobId,chatId,rootRunId,status,content,deadline) VALUES (?,?,?,?,?,?)',
      )
      .run(
        jobId,
        extra.chatId ?? CHAT,
        root.id,
        status,
        extra.content ?? null,
        extra.deadline ?? root.deadline,
      );
  const action = (
    id: string,
    status: string,
    extra: { kind?: string; deadline?: number; content?: string | null } = {},
  ) =>
    store.db
      .prepare(
        'INSERT INTO action_continuations(id,kind,referenceId,chatId,rootRunId,deadline,status,content) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(
        `${extra.kind ?? 'decision'}:${id}`,
        extra.kind ?? 'decision',
        id,
        CHAT,
        root.id,
        extra.deadline ?? root.deadline,
        status,
        extra.content ?? null,
      );
  const nativeStatus = (jobId: string) =>
    (
      store.db.prepare('SELECT status FROM native_continuations WHERE jobId=?').get(jobId) as
        | { status: string }
        | undefined
    )?.status;
  const actionStatus = (id: string) =>
    (
      store.db.prepare('SELECT status FROM action_continuations WHERE referenceId=?').get(id) as
        | { status: string }
        | undefined
    )?.status;
  return { store, root, c, calls, native, action, nativeStatus, actionStatus };
}
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id,
  chatId: CHAT,
  requester: 'owner',
  status: 'completed',
  input: { kind: 'agent', engine: 'fixture', workspaceId: 'w' },
  result: { output: 'done' },
  reason: '',
  ...over,
});

test('Pause retains native and input results while unrelated results still deliver', async (t) => {
  const f = fixture(t);
  const work = new WorkItems(f.store, {
    scopeOf: (_chat, account) => ({ botId: f.store.chat(CHAT).botId, account }),
    assertCurrent: () => {},
  });
  const item = work.open(CHAT, 'owner', {
    title: 'Wait for a result',
    doneWhen: 'Result checked',
  }).item;
  work.executions.bind(f.root.id, work.executions.capture(item.id));
  const delivered: string[] = [];
  const c = new Continuations(
    f.store,
    { job: (id) => job(id) },
    {
      itemExecutions: work.executions,
      busy: async () => false,
      isTask: () => true,
      submit: async (_chat, _content, requestId) => {
        delivered.push(requestId);
      },
    },
  );
  clearInterval(c.timer);
  t.after(() => c.close());
  c.watch(job('held'), f.root);
  c.defer(job('held', { status: 'running' }));
  c.watchExternal('intent', 'answer', CHAT, f.root);
  c.resolveExternal = () => ({ settled: true, result: { answer: 'Useful input' } });
  f.native('unrelated', 'pending');
  work.suspend(
    CHAT,
    'owner',
    { id: item.id, expectedRevision: 1, action: 'pause' },
    { scope: 'private', stopEpoch: 0, assertResume() {} },
    'pause',
  );
  await c.tick();
  assert.deepEqual(delivered, ['native-result-unrelated']);
  assert.equal(f.nativeStatus('held'), 'pending');
  assert.equal(f.actionStatus('answer'), 'pending');
  assert.equal(f.nativeStatus('unrelated'), 'delivered');
});

test('a closed window keeps a settled result as late, and a result with no authority for review', async (t) => {
  const f = fixture(t, {
    jobs: { mine: job('mine'), foreign: job('foreign', { chatId: 'other-chat' }) },
  });
  f.store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, f.root.id);
  f.native('mine', 'pending');
  f.native('foreign', 'submitting');
  await f.c.tick();
  assert.equal(f.nativeStatus('mine'), 'late');
  assert.equal(f.nativeStatus('foreign'), 'needs_review');
  assert.equal(
    (
      f.store.db.prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='error'").get() as {
        n: number;
      }
    ).n,
    1,
    'only the review case is reported',
  );
  assert.equal(f.calls.length, 0);
});

test('a native result is delivered once under one stable key, even after a failed admission', async (t) => {
  let attempts = 0;
  const f = fixture(t, {
    jobs: { once: job('once') },
    submit: () => {
      if (++attempts === 1) throw new Error('busy');
    },
  });
  f.native('once', 'pending');
  await f.c.tick();
  assert.equal(f.nativeStatus('once'), 'submitting');
  await f.c.tick();
  assert.equal(f.nativeStatus('once'), 'delivered');
  await f.c.tick();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0]![2], 'native-result-once');
  assert.equal(f.calls[1]![2], 'native-result-once');
});

test('a recovered tool receiving its deferred result inline does not also submit a duplicate automatic continuation', async (t) => {
  const replayed = job('replayed', { status: 'waiting_approval' });
  const waiting = job('waiting', { status: 'waiting_approval' });
  const f = fixture(t, { jobs: { replayed, waiting } });
  for (const each of [replayed, waiting]) {
    f.c.watch(each, { rootRunId: f.root.id });
    f.c.defer(each);
    each.status = 'completed';
  }
  f.c.defer(replayed);
  await f.c.tick();
  await f.c.tick();
  assert.deepEqual(
    f.calls.map((call) => call[2]),
    ['native-result-waiting'],
  );
});

test('only a non-task, non-input action expires with its window, and a blocked wait always does', async (t) => {
  const past = Date.now() - 1;
  for (const [kind, task, expected] of [
    ['decision', false, 'expired'],
    ['todo', false, 'expired'],
    ['blocked', true, 'expired'],
    ['decision', true, 'pending'],
    ['intent', false, 'pending'],
    ['credential', false, 'pending'],
  ] satisfies [string, boolean, string][]) {
    const f = fixture(t, { isTask: () => task });
    f.c.resolveExternal = () => ({ settled: false });
    f.action('wait', 'pending', { kind, deadline: past });
    await f.c.tick();
    assert.equal(f.actionStatus('wait'), expected, `${kind}${task ? ' in a task' : ''}`);
  }
});

test('an action answered inline while the chat is busy is not delivered a second time', async (t) => {
  let release!: (value?: unknown) => void;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const f = fixture(t, {
    busy: async ({ c }) => {
      await gate;
      return false;
    },
  });
  f.c.resolveExternal = () => ({ settled: true, result: { applied: true } });
  f.c.watchExternal('decision', 'card', CHAT, f.root);
  const ticking = f.c.tick();
  await new Promise((resolve) => setImmediate(resolve));
  f.c.inlineExternal('decision', 'card');
  release();
  await ticking;
  assert.equal(f.calls.length, 0);
  assert.equal(f.actionStatus('card'), 'inline');
});

test('Stop during a delivery wait keeps a later action cancelled, not expired', async (t) => {
  let release!: (value?: unknown) => void;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const f = fixture(t, {
    busy: async () => {
      await gate;
      return false;
    },
  });
  f.c.resolveExternal = () => ({ settled: true, result: { applied: true } });
  f.c.watchExternal('decision', 'first', CHAT, f.root);
  f.action('second', 'pending', { deadline: Date.now() - 1 });
  const ticking = f.c.tick();
  await new Promise((resolve) => setImmediate(resolve));
  f.c.cancelChat(CHAT);
  release();
  await ticking;
  assert.equal(f.calls.length, 0);
  assert.deepEqual(['first', 'second'].map(f.actionStatus), ['cancelled', 'cancelled']);
});
