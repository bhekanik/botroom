import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkItems } from '../../server/work/work-items.ts';
import { Mandates } from '../../server/work/mandates.ts';
import { createGoalRuns } from '../../server/work/goal-runs.ts';
import { WorkWatches } from '../../server/work/watches.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  const work = new WorkItems(
    { db },
    {
      scopeOf: (_chat, account) => (account === 'owner' ? { botId: 'bot', account } : null),
      assertCurrent: () => {},
      now: () => 1000,
    },
  );
  const guard = { scope: 'private-v1', stopEpoch: 0, assertResume() {} };
  const item = work.open(
    'chat',
    'owner',
    { title: 'Read the second page', doneWhen: 'Both pages are compared', nextActionAt: 1000 },
    { runId: 'person-run' },
  ).item;
  return { db, work, item, guard };
}

test('Pause fences an admitted execution and late outcomes without changing unrelated work', () => {
  const h = fixture();
  try {
    const other = h.work.open('chat', 'owner', {
      title: 'Unrelated question',
      doneWhen: 'Answered',
    }).item;
    const captured = h.work.executions.capture(h.item.id, 1);
    h.work.executions.bind('wake-run', captured);
    const paused = h.work.suspend(
      'chat',
      'owner',
      { id: h.item.id, expectedRevision: 1, action: 'pause' },
      h.guard,
      'pause-once',
    );
    assert.equal(paused.item.status, 'pausing');
    assert.throws(() => h.work.executions.assert(captured), { code: 'work_item_suspended' });
    assert.deepEqual(h.work.due(), []);
    assert.equal(
      h.work.forPanel('chat', 'owner').find((row) => row.id === h.item.id)?.status,
      'pausing',
    );
    assert.equal(h.work.executions.held('person-run'), false);
    assert.equal(h.work.executions.capture(other.id).workItemId, other.id);
    assert.throws(
      () =>
        h.work.outcome(
          'chat',
          'owner',
          {
            workItemId: h.item.id,
            outcome: 'continue',
            reason: 'Late result',
            nextAction: 'Repeat page one',
          },
          { runId: 'wake-run' },
        ),
      { code: 'work_item_paused' },
    );
    assert.equal(h.work.outcomeFor('wake-run'), null);
    assert.equal(
      h.work.present(h.work.row(h.item.id, { botId: 'bot', account: 'owner' })).nextActionAt,
      1000,
    );
    h.work.quiescent(h.item.id, paused.item.revision);
    assert.equal(
      h.work.forPanel('chat', 'owner').find((row) => row.id === h.item.id)?.status,
      'paused',
    );
  } finally {
    h.db.close();
  }
});

test('Resume requires the caller’s authority check, current scope and receipts, and keeps old generations fenced', () => {
  const h = fixture();
  try {
    const original = h.work.executions.capture(h.item.id);
    const pause = { id: h.item.id, expectedRevision: 1, action: 'pause' as const };
    const pausing = h.work.suspend('chat', 'owner', pause, h.guard, 'pause-once');
    assert.deepEqual(h.work.suspend('chat', 'owner', pause, h.guard, 'pause-once'), pausing);
    assert.throws(
      () =>
        h.work.suspend('chat', 'owner', { ...pause, expectedRevision: 2 }, h.guard, 'pause-once'),
      /different on retry/,
    );
    h.work.quiescent(h.item.id, 2);
    const resume = { id: h.item.id, expectedRevision: 3, action: 'resume' as const };
    assert.throws(
      () => h.work.suspend('chat', 'owner', resume, { ...h.guard, stopEpoch: 1 }, 'stopped'),
      /original work stopped/,
    );
    assert.throws(
      () => h.work.suspend('chat', 'owner', resume, { ...h.guard, scope: 'shared-v2' }, 'audience'),
      /private audience/,
    );
    assert.throws(
      () =>
        h.work.suspend(
          'chat',
          'owner',
          resume,
          {
            ...h.guard,
            assertResume() {
              throw new Error('The goal expired.');
            },
          },
          'expired',
        ),
      /goal expired/,
    );
    assert.throws(
      () => h.work.suspend('chat', 'other', resume, h.guard, 'other-account'),
      /Only the owner/,
    );
    const resumed = h.work.suspend('chat', 'owner', resume, h.guard, 'resume-once');
    assert.equal(resumed.item.status, 'open');
    assert.equal(resumed.item.nextActionAt, 1000);
    assert.deepEqual(h.work.suspend('chat', 'owner', resume, h.guard, 'resume-once'), resumed);
    assert.throws(() => h.work.executions.assert(original), { code: 'work_item_suspended' });
    assert.doesNotThrow(() => h.work.executions.assert(h.work.executions.capture(h.item.id)));
  } finally {
    h.db.close();
  }
});

test('Execution bindings survive reconstruction and cannot be rebound to another item', () => {
  const h = fixture();
  try {
    const execution = h.work.executions.capture(h.item.id);
    h.work.executions.bind('wake-run', execution);
    h.work.executions.link('native-result-job-one', 'wake-run');
    const restored = new WorkItems(
      { db: h.db },
      { scopeOf: (_chat, account) => ({ botId: 'bot', account }), assertCurrent: () => {} },
    );
    assert.deepEqual({ ...restored.executions.request('native-result-job-one') }, execution);
    const other = restored.open('chat', 'owner', { title: 'Other', doneWhen: 'Done' }).item;
    assert.throws(
      () => restored.executions.bind('wake-run', restored.executions.capture(other.id)),
      /changed on retry/,
    );
    restored.suspend(
      'chat',
      'owner',
      { id: h.item.id, expectedRevision: 1, action: 'pause' },
      h.guard,
      'pause',
    );
    assert.throws(
      () => restored.executions.assert(restored.executions.request('native-result-job-one')),
      { code: 'work_item_suspended' },
    );
  } finally {
    h.db.close();
  }
});

test('The Work suspension owner never recreates a mandate or resets its accounting window', () => {
  const h = fixture();
  try {
    h.db.exec(
      'CREATE TABLE runs(id TEXT,rootRunId TEXT); CREATE TABLE cost_events(at INTEGER,runId TEXT,amountMicros INTEGER)',
    );
    h.db.prepare('INSERT INTO runs VALUES (?,?)').run('original-slice', 'original-root');
    h.db.prepare('INSERT INTO cost_events VALUES (?,?,?)').run(1100, 'original-slice', 1234);
    const ended: string[] = [];
    const mandates = new Mandates(h.db, {
      now: () => 1000,
      endTask: (root) => {
        ended.push(root);
      },
    });
    const original = mandates.create({
      workItemId: h.item.id,
      rootRunId: 'original-root',
      chatId: 'chat',
      botId: 'bot',
      account: 'owner',
      cardId: 'original-card',
      spendLimitMicros: 5000,
      endsAt: 9000,
    });
    h.work.suspend(
      'chat',
      'owner',
      { id: h.item.id, expectedRevision: 1, action: 'pause' },
      h.guard,
      'pause',
    );
    h.work.quiescent(h.item.id, 2);
    h.work.suspend(
      'chat',
      'owner',
      { id: h.item.id, expectedRevision: 3, action: 'resume' },
      h.guard,
      'resume',
    );
    assert.deepEqual({ ...mandates.get(h.item.id) }, { ...original });
    assert.equal(mandates.spent(original), 1234);
    assert.deepEqual(ended, []);
  } finally {
    h.db.close();
  }
});

test('Goal Stop before a future deadline removes the item from due work without reopening authority', async () => {
  const h = fixture();
  try {
    const item = h.work.open('chat', 'owner', {
      title: 'Future goal',
      doneWhen: 'Checked',
      nextActionAt: 2000,
    }).item;
    const watches = new WorkWatches(
      { db: h.db },
      {
        work: h.work,
        now: () => 1000,
        probe: async () => {
          throw new Error('No network in this test.');
        },
      },
    );
    watches.set('chat', 'owner', { id: item.id, url: 'https://example.com/', everyMinutes: 5 });
    const watchBefore = watches.rowForItem(item.id);
    const mandates = new Mandates(h.db, { now: () => 1000 });
    mandates.create({
      workItemId: item.id,
      rootRunId: 'original-root',
      chatId: 'chat',
      botId: 'bot',
      account: 'owner',
      cardId: 'card',
      spendLimitMicros: 5000,
      endsAt: 9000,
    });
    const goals = createGoalRuns({
      db: h.db,
      mandates,
      workItems: h.work,
      cardLines: () => [],
      log: () => {},
      submit: async () => ({ wait: async () => {} }),
      tell: () => {},
      botName: () => 'Bot',
      zone: () => 'UTC',
      now: () => 1000,
    });
    const result = goals.act('owner', item.id, 'stop');
    assert.equal(result.state, 'ended');
    assert.equal(result.endReason, 'stopped');
    assert.equal(
      (await goals.run(item))?.hold,
      true,
      'a previously selected stopped goal cannot fall back to ordinary autonomy',
    );
    assert.equal(
      h.work.due(2001).some((row) => row.id === item.id),
      false,
    );
    assert.equal(
      watches.due(400000).some((row) => row.item.id === item.id),
      false,
    );
    assert.deepEqual(
      watches.rowForItem(item.id),
      watchBefore,
      'the watch and its baseline remain retained',
    );
    const stopped = h.work.row(item.id, { botId: 'bot', account: 'owner' });
    assert.equal(stopped.nextActionAt, 2000, 'the due intent stays as evidence, not eligibility');
    assert.equal(stopped.status, 'pausing');
    h.work.quiescent(item.id, stopped.revision);
    assert.throws(
      () =>
        h.work.suspend(
          'chat',
          'owner',
          { id: item.id, expectedRevision: stopped.revision + 1, action: 'resume' },
          { scope: '', stopEpoch: 0, assertResume() {} },
          'resume-stopped',
        ),
      /stopped/,
    );
    assert.equal(mandates.live(item.id), null);
  } finally {
    h.db.close();
  }
});
