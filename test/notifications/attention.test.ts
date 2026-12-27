import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { CommittedAttention as Attention } from '../support/committed-attention.ts';
import { filterAttention } from '../../server/application/privacy-routes.ts';
import { fake } from '../support/fake.ts';
import type { AttentionEvent, TranscriptView } from '../../server/notifications/index.ts';
import type { Privacy } from '../../server/access/index.ts';

const entry = (id: string | number, content = '👍', timestamp?: number) => ({
  id,
  model: [{ role: 'assistant', content, ...(timestamp === undefined ? {} : { timestamp }) }],
});
const EPOCH_CLOCK = () => 86_400_000;
function seed(store: Store) {
  const bot = store.createBot({ name: 'A', instructions: 'Help', provider: 'test', model: 'test' });
  store.addChat('a', bot.id, 'A');
  store.addChat('b', bot.id, 'B');
}
test(
  'sparse receipts merge two tabs, keep offscreen replies and other accounts unread across restart/replay',
  { timeout: 3000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-u4-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = join(dir, 'app.sqlite');
    let store = new Store(path);
    seed(store);
    const view = {
      entries: [entry('old', 'One', 0), entry('new', 'Two', 1700000000000)],
      docs: {
        'pi.live': {
          generation: {
            message: { role: 'assistant', content: [{ type: 'text', text: 'Not committed' }] },
          },
        },
      },
    };
    let held: Promise<unknown> | null = null,
      release!: (value?: unknown) => void;
    let attention = new Attention(store, {
      now: EPOCH_CLOCK,
      monitor: async () => {
        await held;
        return view;
      },
      pending: () => [{ chatId: 'a', kind: 'input', target: 'intent-question' }],
    });
    let state = await attention.snapshot('one', 'a');
    assert.equal(state.unread.length, 2);
    assert.equal(state.received[0]!.timestamp, 0);
    const [old, latest] = state.unread as [AttentionEvent, AttentionEvent];
    const roster = await attention.snapshot('one');
    const item = roster.items.find((item) => item.target === `received-${old.id}`);
    assert.ok(item && 'messageKey' in item);
    assert.equal(item.messageKey, old.messageKey);
    attention.read('one', { chatId: 'a', eventIds: [latest.id], context: 'session' });
    assert.equal((await attention.snapshot('one', 'a')).unread[0]!.id, old.id);
    assert.equal((await attention.snapshot('two', 'a')).unread.length, 2);
    assert.equal(
      (await attention.snapshot('one', 'a')).items.some((i) => i.kind === 'input'),
      true,
    );
    held = new Promise((resolve) => {
      release = resolve;
    });
    const concurrent = attention.snapshot('one', 'a');
    await Promise.all([
      Promise.resolve().then(() => attention.read('one', { chatId: 'a', eventIds: [old.id] })),
      Promise.resolve().then(() =>
        attention.read('one', { chatId: 'a', eventIds: [latest.id, latest.id] }),
      ),
    ]);
    release();
    assert.equal(
      (await concurrent).unread.length,
      0,
      'a snapshot already under way keeps the receipts',
    );
    assert.equal((await attention.snapshot('one', 'a')).unread.length, 0);
    store.close();
    store = new Store(path);
    attention = new Attention(store, { now: EPOCH_CLOCK, monitor: async () => view });
    assert.equal((await attention.snapshot('one', 'a')).unread.length, 0);
    assert.equal((await attention.snapshot('two', 'a')).unread.length, 2);
    view.entries.push(entry('third'));
    state = await attention.snapshot('one', 'a');
    assert.equal(state.unread.length, 1);
    assert.equal(state.unread[0]!.timestamp, null);
    store.close();
  },
);

test('committed failures remain distinct and expiry/Stop follow current run state rather than emoji text', async () => {
  const store = new Store(':memory:');
  seed(store);
  const attention = new Attention(store, {
    monitor: async (chat) =>
      chat === 'a'
        ? {
            entries: [
              {
                id: 7,
                model: [
                  {
                    role: 'assistant',
                    content: [],
                    errorMessage: 'Fixture failure',
                    timestamp: NaN,
                  },
                ],
              },
            ],
          }
        : { entries: [] },
  });
  const run = store.beginRun('a', 'run');
  store.finishRun(run!.id, 'failed');
  let state = await attention.snapshot('one', 'a');
  assert.equal(state.unread.length, 1);
  assert.equal(state.unread[0]!.kind, 'failure');
  assert.equal(state.items.filter((i) => i.kind === 'failure').length, 1);
  attention.read('one', { chatId: 'a', eventIds: [state.unread[0]!.id] });
  state = await attention.snapshot('one', 'a');
  assert.equal(state.items[0]!.target, 'work-status');
  const next = store.beginRun('a', 'next');
  store.finishRun(next!.id, 'cancelled');
  assert.equal((await attention.snapshot('one', 'a')).items.length, 0);
  const expired = store.beginRun('a', 'expired');
  store.db.prepare('UPDATE runs SET deadline=0 WHERE id=?').run(expired!.id);
  assert.equal(
    ((await attention.snapshot('one', 'a')).items[0] as { status: string }).status,
    'expired',
  );
  store.close();
});

test('readThrough marks every unread result up to `through` across chats, however many, and is a no-op the second time', async () => {
  const store = new Store(':memory:');
  seed(store);
  const entries = Array.from({ length: 80 }, (_, i) => entry(i + 1, `reply ${i}`));
  const attention = new Attention(store, {
    monitor: async (chat) => ({ entries: chat === 'a' ? entries : entries.slice(0, 30) }),
  });
  let state = await attention.snapshot('one', 'a');
  assert.equal(state.chats.find((c) => c.chatId === 'a')!.unread, 80);
  assert.ok(
    state.items.filter((i) => i.chatId === 'a').length < 80,
    'the page only lists a bounded part of them',
  );
  const through = Math.max(
    ...state.items
      .filter((i) => i.kind === 'result')
      .map((i) => (i as { eventId: number }).eventId),
  );
  const saved = attention.readThrough('one', { through });
  assert.equal(saved.saved, true);
  assert.equal(saved.marked, 110);
  state = await attention.snapshot('one', 'a');
  assert.deepEqual(
    state.chats.map((c) => c.unread),
    [0, 0],
  );
  assert.equal(attention.readThrough('one', { through }).marked, 0);
  assert.equal(
    (store.db.prepare('SELECT COUNT(*) AS n FROM attention_reads').get() as { n: number }).n,
    110,
  );
  store.close();
});

test('readThrough never marks an event newer than `through`, a failure, another account’s, or a chat outside `chats`', async () => {
  const store = new Store(':memory:');
  seed(store);
  const view = {
    entries: [
      entry(1, 'one'),
      { id: 2, model: [{ role: 'assistant', content: [], errorMessage: 'It broke' }] },
      entry(3, 'three'),
    ],
  };
  const attention = new Attention(store, {
    monitor: async (chat) => (chat === 'a' ? view : { entries: [entry(9, 'b-only')] }),
  });
  const first = await attention.snapshot('one', 'a');
  const ids = Object.fromEntries(first.unread.map((e) => [JSON.parse(e.messageKey)[0], e.id]));
  attention.readThrough('one', { through: ids[1] });
  let state = await attention.snapshot('one', 'a');
  assert.deepEqual(
    state.unread.map((e) => JSON.parse(e.messageKey)[0]),
    [2, 3],
  );
  attention.readThrough('one', { through: ids[3] });
  state = await attention.snapshot('one', 'a');
  assert.deepEqual(
    state.unread.map((e) => [JSON.parse(e.messageKey)[0], e.kind]),
    [[2, 'failure']],
  );
  assert.equal((await attention.snapshot('two', 'a')).unread.length, 3);
  const everything = Number.MAX_SAFE_INTEGER;
  assert.equal(
    attention.readThrough('two', { through: everything }, { chats: new Set(['b']) }).marked,
    1,
  );
  assert.equal((await attention.snapshot('two', 'a')).unread.length, 3);
  assert.equal(attention.readThrough('two', { through: everything, chatId: 'a' }).marked, 2);
  assert.equal((await attention.snapshot('two', 'a')).unread.map((e) => e.kind).join(), 'failure');
  store.close();
});

test('result items are capped across all chats (newest 300), every failure and pending input stays, counts stay exact, and the open chat keeps its events (R3-P3)', async () => {
  const store = new Store(':memory:');
  const bot = store.createBot({ name: 'A', instructions: 'Help', provider: 'test', model: 'test' });
  const chats = Array.from({ length: 20 }, (_, i) => `c${String(i).padStart(2, '0')}`);
  for (const [i, id] of chats.entries()) {
    store.addChat(id, bot.id, id);
    store.db
      .prepare('UPDATE chats SET created=? WHERE id=?')
      .run(new Date(Date.UTC(2026, 10, 1) + i).toISOString(), id);
  }
  const entries = (chat: string) => [
    ...Array.from({ length: 60 }, (_, i) => entry(`${chat}-r${i}`, `Reply ${i}`)),
    { id: `${chat}-f`, model: [{ role: 'assistant', content: [], errorMessage: 'Broke' }] },
  ];
  const attention = new Attention(store, {
    monitor: async (id) => ({ entries: entries(id) }),
    pending: () => [{ chatId: 'c00', kind: 'input', target: 'intent-q' }],
  });
  const state = await attention.snapshot('one', 'c05');
  assert.ok(
    state.chats.every((c) => c.unread === 61 && c.replies === 60 && c.failures === 1),
    'counts see every unread event',
  );
  const results = state.items.filter((i) => i.kind === 'result');
  assert.equal(state.items.filter((i) => i.kind === 'failure').length, 20, 'every unread failure');
  assert.equal(state.items.filter((i) => i.kind === 'input').length, 1, 'every pending input');
  const keyOf = new Map(
    (
      store.db.prepare('SELECT id,messageKey FROM attention_events').all() as {
        id: number;
        messageKey: string;
      }[]
    ).map((row) => [row.id, row.messageKey]),
  );
  const newest = ['c00', 'c01', 'c02', 'c03', 'c04', 'c05'];
  assert.deepEqual(
    results.map((i) => keyOf.get((i as { eventId: number }).eventId)!).sort(),
    chats
      .flatMap((chat) => [
        `["${chat}-r0",0]`,
        ...(newest.includes(chat)
          ? Array.from({ length: 49 }, (_, i) => `["${chat}-r${i + 11}",0]`)
          : []),
      ])
      .sort(),
    'the newest 300, and every chat keeps its oldest unread reply',
  );
  assert.equal(results.length, 314);
  assert.deepEqual(
    [...new Set(results.map((i) => i.chatId))].sort(),
    chats,
    'no chat loses its Results row to the cap',
  );
  const open = state.unread.filter((e) => e.kind === 'reply');
  assert.equal(open.length, 50, 'the oldest unread and the latest 49 replies, beside its failure');
  assert.ok(open.some((e) => e.messageKey === '["c05-r0",0]'));
  attention.readThrough('one', {
    through: Math.max(...results.map((i) => (i as { eventId: number }).eventId)),
  });
  assert.ok((await attention.snapshot('one', 'c05')).chats.every((c) => c.replies === 0));
  store.close();
});

test('another account’s private unread replies never change what this account is shown (cap runs after visibility)', async () => {
  const store = new Store(':memory:');
  const bot = store.createBot({ name: 'A', instructions: 'Help', provider: 'test', model: 'test' });
  store.addChat('mine', bot.id, 'Mine');
  const views: Record<string, TranscriptView> = {
    mine: { entries: Array.from({ length: 5 }, (_, i) => entry('m' + i, 'mine ' + i)) },
  };
  const attention = new Attention(store, { monitor: async (chat) => views[chat] });
  const privacy = fake<Pick<Privacy, 'visible'>>({ visible: () => ({ chats: new Set(['mine']) }) });
  const shown = async () => {
    const raw = await attention.snapshot('A', null, { visibleChats: new Set(['mine']) });
    const seen = filterAttention(raw, privacy, 'A', { store }, () => false);
    return seen.items
      .filter((i) => i.kind === 'result')
      .map((i) => (i as { eventId: number }).eventId);
  };
  const before = await shown();
  assert.equal(before.length, 5);
  for (let c = 0; c < 7; c++) {
    const id = 'theirs' + c;
    store.addChat(id, bot.id, id);
    views[id] = { entries: Array.from({ length: 60 }, (_, i) => entry(id + '-' + i, 'x')) };
  }
  assert.deepEqual(
    await shown(),
    before,
    'more than 300 unread replies elsewhere change nothing for this account',
  );
  store.close();
});

test('a failure the reader has had in front of them stops counting, and a newer failure counts again', async () => {
  const store = new Store(':memory:');
  seed(store);
  store.db.exec('CREATE TABLE execution_jobs(id TEXT, chatId TEXT, status TEXT)');
  const entries: unknown[] = [];
  const attention = new Attention(store, {
    monitor: async (chat) => ({ entries: chat === 'a' ? (entries as never) : [] }),
    pending: () => [
      { chatId: 'a', kind: 'failure' as const, target: 'job-from-a-scheduled-thread', at: 1 },
    ],
  });
  const reader = { account: 'owner' };
  const me = { account: 'owner', accountId: 'user-1' };
  const failures = async () =>
    (await attention.snapshot('user-1', 'a', reader)).items
      .filter((item) => item.kind === 'failure')
      .map((item) => item.target);
  const run = store.beginRun('a', 'run')!;
  store.finishRun(run.id, 'failed');
  entries.push({
    id: 7,
    model: [
      { role: 'assistant', content: [], errorMessage: 'It broke', timestamp: run.created + 1 },
    ],
  });
  assert.equal((await failures()).length, 2);
  attention.seeFailure(me, { chatId: 'a', runId: run.id });
  attention.seeFailure(me, { chatId: 'a', runId: 'job-from-a-scheduled-thread' });
  assert.deepEqual(await failures(), []);
  assert.throws(() => attention.seeFailure(me, { chatId: 'a', runId: 'job-unknown' }));
  assert.equal(
    (await attention.snapshot('user-2', 'a', { account: 'other' })).items.length > 0,
    true,
    'another account still has it',
  );
  const next = store.beginRun('a', 'next')!;
  store.finishRun(next.id, 'failed');
  assert.deepEqual(await failures(), ['work-status']);
  attention.seeThreads(me, ['a']);
  assert.deepEqual(await failures(), []);
  store.close();
});

test('seeFailure marks an overdue running run seen even before the expiry sweep runs', async () => {
  const store = new Store(':memory:');
  seed(store);
  const attention = new Attention(store, { monitor: async () => ({ entries: [] }) });
  const run = store.beginRun('a', 'overdue-run')!;
  store.db.prepare('UPDATE runs SET deadline=? WHERE id=?').run(Date.now() - 1, run.id);
  const me = { account: 'owner', accountId: 'user-1' };
  const before = (await attention.snapshot('user-1', 'a', { account: 'owner' })).items.filter(
    (item) => item.kind === 'failure',
  );
  assert.equal(before.length, 1);
  assert.deepEqual(attention.seeFailure(me, { chatId: 'a', runId: run.id }), { saved: true });
  const after = (await attention.snapshot('user-1', 'a', { account: 'owner' })).items.filter(
    (item) => item.kind === 'failure',
  );
  assert.deepEqual(after, []);
  store.close();
});
