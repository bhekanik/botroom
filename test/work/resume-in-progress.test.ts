import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkItems } from '../../server/work/work-items.ts';
import type { TestContext } from 'node:test';

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const state = { now: 10_000, stalled: [] as string[] };
  const work = new WorkItems(
    { db },
    {
      scopeOf: (chatId, account) =>
        account === 'owner' && ['chat1', 'chat2'].includes(chatId)
          ? { botId: 'bot', account }
          : null,
      assertCurrent: () => {},
      now: () => state.now,
      onStalled: (item) => state.stalled.push(item.id),
    },
  );
  let n = 0;
  const open = (
    chatId: string,
    title: string,
    extra: Record<string, unknown> = {},
    runId = 'earlier',
    worked = true,
  ) => {
    const item = work.open(
      chatId,
      'owner',
      { title, doneWhen: `${title} is done`, nextAction: `Do ${title}`, ...extra },
      { taskId: `open-${++n}`, chatId, account: 'owner', runId },
    ).item;
    if (!worked) db.prepare('UPDATE work_items SET lastRunId=NULL WHERE id=?').run(item.id);
    return item;
  };
  t.after(() => db.close());
  return { db, state, work, open };
}

const row = (h: ReturnType<typeof fixture>, id: string) =>
  h.db.prepare('SELECT * FROM work_items WHERE id=?').get(id) as {
    status: string;
    revision: number;
    nextActionAt: number | null;
    waitingOn: string | null;
  };

test('with no room the item wakes now, once, and nothing is nudged', (t) => {
  const h = fixture(t);
  const item = h.open('chat1', 'Boiler quotes');
  const result = h.work.resume('chat1', 'owner', { id: 'side-1', room: false });
  assert.equal(result?.action, 'wake');
  assert.equal(row(h, item.id).nextActionAt, 10_000);
  assert.equal(row(h, item.id).revision, item.revision);
  assert.equal(h.work.nudgeTarget('side-1'), null);
  assert.deepEqual(
    h.work.due(10_000).map((due) => due.id),
    [item.id],
  );
});

test('an item nudged three times with no change becomes blocked with no_progress, and a change resets the count', (t) => {
  const h = fixture(t);
  const item = h.open('chat1', 'Boiler quotes');
  for (const id of ['a', 'b'])
    assert.equal(h.work.resume('chat1', 'owner', { id, room: true })?.action, 'nudge');
  h.db.prepare('UPDATE work_items SET revision=revision+1 WHERE id=?').run(item.id);
  for (const id of ['c', 'd'])
    assert.equal(h.work.resume('chat1', 'owner', { id, room: true })?.action, 'nudge');
  assert.deepEqual(h.state.stalled, []);
  const blocked = h.work.resume('chat1', 'owner', { id: 'e', room: true });
  assert.equal(blocked?.action, 'blocked');
  assert.equal(row(h, item.id).status, 'blocked');
  assert.match(row(h, item.id).waitingOn ?? '', /^no_progress/);
  assert.deepEqual(h.state.stalled, [item.id]);
  assert.equal(h.work.resume('chat1', 'owner', { id: 'f', room: true }), null);
});

test('an item with its own pending resumer does not suppress another unfinished item here', (t) => {
  const h = fixture(t);
  const available = h.open('chat1', 'Available item');
  const pending = h.open('chat1', 'Owned result pending');
  const resumed = h.work.resume('chat1', 'owner', {
    id: 'side-question',
    room: true,
    eligible: (item) => item.id !== pending.id,
  });
  assert.equal(resumed?.action, 'nudge');
  assert.equal(resumed?.item.id, available.id);
  assert.equal(row(h, pending.id).nextActionAt, null);
});
