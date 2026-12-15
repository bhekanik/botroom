import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { recentWakeReplies } from '../../server/work/wake-threads.ts';
import { Wake } from '../../server/work/wake.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { DeepPartial } from '../support/fake.ts';
import type { RunOutcomeRow, WakeResult, WorkItem } from '../../server/work/index.ts';

type WakeWork = ConstructorParameters<typeof Wake>[1];
type WakeOptions = ConstructorParameters<typeof Wake>[2];
type Calls = { deferred: unknown[][]; cleared: unknown[][]; done?: boolean };

function fixture(
  t: TestContext,
  runWake: WakeOptions['runWake'],
  runFailure?: WakeOptions['runFailure'],
) {
  const store = new Store(':memory:');
  const calls: Calls = { deferred: [], cleared: [] };
  const item = fake<WorkItem>({
    id: 'work-1',
    botId: 'bot',
    account: 'owner',
    title: 'Reply to the council',
    nextActionAt: 1_000,
    status: 'open',
  });
  const work = fake<WakeWork>({
    due: () => (calls.done ? [] : [item]),
    deferWake: (id, dueAt, nextAt, now) => {
      calls.deferred.push([id, dueAt, nextAt, now]);
      calls.done = true;
    },
    clearDue: (id, dueAt, now) => {
      calls.cleared.push([id, dueAt, now]);
      calls.done = true;
    },
  });
  const wake = new Wake(store, work, {
    runWake,
    runFailure,
    now: () => 2_000,
    intervalMs: 60_000,
  });
  t.after(() => {
    wake.close();
    store.close();
  });
  return { store, wake, item, calls };
}

const result = (outcome: DeepPartial<RunOutcomeRow>, text = 'I checked the thread.') =>
  fake<WakeResult>({ deskChatId: 'desk-1', taskChatId: 'task-1', runId: 'run-1', outcome, text });

test('continue without a wake time backs off quietly instead of looping', async (t) => {
  let runs = 0;
  const h = fixture(t, async () => {
    runs++;
    return result({
      outcome: 'continue',
      reason: 'More to do',
      nextAction: 'Check the portal again',
    });
  });
  await h.wake.tick();
  assert.equal(runs, 1);
  assert.equal(h.calls.deferred.length, 1);
  assert.equal(h.calls.deferred[0]![2], 2_000 + 15 * 60_000);
  assert.equal(h.calls.cleared.length, 0);
});

test('a failed wake is recorded and backed off, never retried immediately', async (t) => {
  let runs = 0;
  const h = fixture(t, async () => {
    runs++;
    throw new Error('provider unavailable');
  });
  await h.wake.tick();
  assert.equal(runs, 1);
  assert.equal(h.calls.deferred.length, 1);
  const row = h.store.db
    .prepare('SELECT status,error FROM wake_runs WHERE workItemId=?')
    .get('work-1') as { status: string; error: string | null };
  assert.equal(row.status, 'failed');
  assert.match(row.error!, /provider unavailable/);
});

test('a wake whose run failed records the run failure as the reason its ending shows', async (t) => {
  const h = fixture(
    t,
    async () => fake<WakeResult>({ runId: 'run-1', error: 'limit reached' }),
    (runId) => (runId === 'run-1' ? { kind: 'quota' } : null),
  );
  await h.wake.tick();
  const row = h.store.db
    .prepare("SELECT outcome,reasonCode FROM delivery_receipts WHERE source='wake'")
    .get();
  assert.deepEqual({ ...row }, { outcome: 'not_accepted', reasonCode: 'quota' });
});

test('a wake left running or pending by a restart is failed at startup and backed off, not started again', async (t) => {
  for (const status of ['pending', 'running']) {
    let runs = 0;
    const h = fixture(t, async () => {
      runs++;
      return result({ outcome: 'done' });
    });
    h.store.db
      .prepare(
        "INSERT INTO wake_runs(id,workItemId,botId,account,dueAt,status,created) VALUES ('old','work-1','bot','owner',1000,?,1)",
      )
      .run(status);
    const restarted = new Wake(
      h.store,
      { ...h.wake.work },
      { runWake: h.wake.runWake, now: () => 2_000, intervalMs: 60_000 },
    );
    t.after(() => restarted.close());
    await restarted.tick();
    assert.equal(runs, 0, status);
    const row = h.store.db.prepare("SELECT status,error FROM wake_runs WHERE id='old'").get() as {
      status: string;
      error: string;
    };
    assert.equal(row.status, 'failed', status);
    assert.match(row.error, /restarted/);
    assert.deepEqual(h.calls.deferred, [['work-1', 1000, 2_000 + 15 * 60_000, 2_000]], status);
  }
});

test('a hook that throws after a wake was delivered leaves it delivered and reports the hook error', async (t) => {
  for (const hook of ['delivered', 'afterOutcome']) {
    const h = fixture(t, async () => result({ outcome: 'wait', reason: 'Waiting on the council' }));
    const logs: string[] = [];
    h.wake.log = (text) => logs.push(text);
    if (hook === 'delivered')
      h.wake.delivered = () => {
        throw new Error('journal write failed');
      };
    else
      h.wake.work.clearDue = () => {
        throw new Error('next due time failed');
      };
    await h.wake.tick();
    const row = h.store.db
      .prepare('SELECT status,error FROM wake_runs WHERE workItemId=?')
      .get('work-1') as { status: string; error: string | null };
    assert.equal(row.status, 'delivered', hook);
    assert.equal(row.error, null, hook);
    assert.match(
      logs.join('\n'),
      hook === 'delivered' ? /journal write failed/ : /next due time failed/,
      hook,
    );
  }
});

test('deliveredEntries returns delivery timestamps from receipts and falls back to wake creation time', async (t) => {
  const h = fixture(t, async () =>
    result({ outcome: 'ask', reason: 'Need confirmation' }, 'Checking in.'),
  );
  let clock = 2_000;
  h.wake.now = () => {
    clock += 500;
    return clock;
  };
  await h.wake.tick();
  h.store.db
    .prepare(
      `INSERT INTO wake_runs(id,workItemId,botId,account,dueAt,deskChatId,status,content,reply,created)
       VALUES ('earlier-no-receipt','work-0','bot','owner',900,'desk-1','delivered','Wake result for "Old" · Done\nDone.','Done.',1500)`,
    )
    .run();

  const delivered = h.wake.deliveredEntries('desk-1');
  assert.equal(delivered.length, 2);
  assert.equal(delivered[0]!.id, 'earlier-no-receipt');
  assert.equal(delivered[0]!.at, 1_500);
  assert.equal(delivered[0]!.reply, 'Done.');
  assert.equal(delivered[1]!.reply, 'Checking in.');
  const receipt = h.store.db
    .prepare("SELECT createdAt FROM delivery_receipts WHERE source='wake' AND sourceId=?")
    .get(delivered[1]!.id) as { createdAt: number };
  assert.equal(delivered[1]!.at, receipt.createdAt);
});

test('wake history stays with one account, bot, desk, item and unchanged watch', (t) => {
  const { store } = fixture(t, async () => null);
  const scope = {
    deskChatId: 'desk',
    account: 'owner',
    botId: 'bot',
    workItemId: 'item',
    watchId: 'watch',
    pageRevision: 1,
  };
  const now = Date.now();
  const insert = store.db.prepare(`INSERT INTO wake_runs
    (id,deskChatId,account,botId,workItemId,watchId,dueAt,status,reply,created)
    VALUES (?, 'desk','owner','bot','item','watch',?,?,?,?)`);
  for (let n = 0; n < 5; n++) insert.run('run-' + n, n, 'delivered', 'change ' + n, now - n);
  insert.run('quiet', 6, 'recorded', 'private', now);
  const history = recentWakeReplies(store.db, scope);
  assert.deepEqual(
    history.map((row) => row.text),
    ['change 0', 'change 1', 'change 2', 'change 3'],
  );
  for (const other of [
    { deskChatId: 'new' },
    { account: 'guest' },
    { botId: 'other' },
    { workItemId: 'another' },
    { watchId: null },
    { watchId: 'other' },
    { pageRevision: 2 },
  ]) {
    assert.deepEqual(recentWakeReplies(store.db, { ...scope, ...other }), []);
  }
  store.db.prepare('UPDATE wake_runs SET created=?').run(now - 86400001);
  assert.deepEqual(recentWakeReplies(store.db, scope), []);
});
