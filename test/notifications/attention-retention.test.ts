import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { CommittedAttention as Attention } from '../support/committed-attention.ts';
import type { TestContext } from 'node:test';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 19, 3, 0);
const entry = (id: string, timestamp?: number) => ({
  id,
  model: [
    {
      role: 'assistant',
      content: `Reply ${id}`,
      ...(timestamp === undefined ? {} : { timestamp }),
    },
  ],
});

async function world(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-attention-retention-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'app.sqlite');
  const clock = { now: T0 };
  const views = new Map<string, ReturnType<typeof entry>[]>();
  const open = () => {
    const store = new Store(path);
    const attention = new Attention(store, {
      monitor: async (id) => ({ entries: views.get(id) ?? [] }),
      now: () => clock.now,
    });
    return { store, attention };
  };
  let current = open();
  const bot = current.store.createBot({
    name: 'A',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  current.store.addChat('a', bot.id, 'A');
  current.store.addChat('b', bot.id, 'B');
  t.after(() => {
    try {
      current.store.close();
    } catch {}
  });
  return {
    clock,
    views,
    get store() {
      return current.store;
    },
    get attention() {
      return current.attention;
    },
    restart() {
      current.store.close();
      current = open();
      return current;
    },
    events() {
      return (
        current.store.db
          .prepare(
            "SELECT chatId, json_extract(messageKey,'$[0]') AS entry FROM attention_events ORDER BY id",
          )
          .all() as { chatId: string; entry: string }[]
      )
        .map((row) => `${row.chatId}:${row.entry}`)
        .sort();
    },
    reads() {
      return (
        current.store.db
          .prepare(
            "SELECT r.accountId, json_extract(e.messageKey,'$[0]') AS entry FROM attention_reads r LEFT JOIN attention_events e ON e.id=r.eventId ORDER BY r.accountId, r.eventId",
          )
          .all() as { accountId: string; entry: string | null }[]
      )
        .map((row) => `${row.accountId}:${row.entry}`)
        .sort();
    },
    receipts() {
      return (
        current.store.db
          .prepare("SELECT text FROM activity WHERE kind='retention' ORDER BY id")
          .all() as { text: string }[]
      ).map((row) => row.text);
    },
  };
}

function journalVerifies(store: Store) {
  const rows = store.db
    .prepare('SELECT chatId, seq, payloadJson, hash FROM journal_entries ORDER BY chatId, seq')
    .all() as { chatId: string; seq: number; payloadJson: string; hash: string }[];
  const next = new Map<string, number>();
  for (const row of rows) {
    if (createHash('sha256').update(row.payloadJson).digest('hex') !== row.hash) return false;
    const want = (next.get(row.chatId) ?? 0) + 1;
    if (row.seq !== want) return false;
    next.set(row.chatId, want);
  }
  return true;
}

async function seeded(t: TestContext) {
  const w = await world(t);
  w.views.set('a', [
    entry('old', T0 - 5 * DAY - 1),
    entry('edge', T0 - 5 * DAY),
    entry('fresh', T0),
    entry('unknown'),
  ]);
  w.views.set('b', [entry('b-old', T0 - 5 * DAY - 1), entry('b-fresh', T0)]);
  for (const [chatId, list] of w.views)
    for (const item of list)
      w.store.journalAppend(
        chatId,
        'message',
        { text: item.model[0]!.content },
        { authorKind: 'bot' },
      );
  const ids = Object.fromEntries(
    (await w.attention.snapshot('one', 'a')).received.map((event) => [
      JSON.parse(event.messageKey)[0],
      event.id,
    ]),
  );
  w.attention.read('one', { chatId: 'a', eventIds: [ids.old, ids.fresh] });
  w.attention.read('two', { chatId: 'a', eventIds: [ids.fresh, ids.edge] });
  w.clock.now = T0 + 85 * DAY;
  return w;
}

test('an event past 90 days goes with its receipts; the cutoff, newer and undated events stay, in every chat and for every account', async (t) => {
  const w = await seeded(t);
  const journalBefore = (
    w.store.db.prepare('SELECT COUNT(*) AS n FROM journal_entries').get() as { n: number }
  ).n;
  assert.deepEqual(w.attention.expire(), { events: 2, reads: 1, more: false });
  assert.deepEqual(w.events(), ['a:edge', 'a:fresh', 'a:unknown', 'b:b-fresh']);
  assert.deepEqual(
    w.reads(),
    ['one:fresh', 'two:edge', 'two:fresh'],
    'the other account’s receipts and every receipt of a kept event stay',
  );
  assert.equal(
    (w.store.db.prepare('SELECT COUNT(*) AS n FROM journal_entries').get() as { n: number }).n,
    journalBefore,
    'the replies stay in the journal',
  );
  assert.equal(journalVerifies(w.store), true);
});

test('a failure midway leaves every row, the unread list and no receipt', async (t) => {
  const w = await seeded(t);
  const events = w.events(),
    reads = w.reads();
  const unreadBefore = (await w.attention.snapshot('two', 'a')).chats.find(
    (chat) => chat.chatId === 'a',
  )!.unread;
  w.store.db.exec(
    "CREATE TEMP TRIGGER fail_event_delete BEFORE DELETE ON attention_events BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  );
  assert.throws(() => w.attention.expire(), /disk full/);
  assert.deepEqual(w.events(), events);
  assert.deepEqual(w.reads(), reads);
  assert.equal(w.receipts().length, 0);
  assert.equal(
    (await w.attention.snapshot('two', 'a')).chats.find((chat) => chat.chatId === 'a')!.unread,
    unreadBefore,
  );
  w.store.db.exec('DROP TRIGGER fail_event_delete');
  const log = t.mock.method(w.store, 'log', () => {
    throw new Error('activity unwritable');
  });
  assert.throws(() => w.attention.expire(), /activity unwritable/);
  assert.deepEqual(w.events(), events);
  assert.deepEqual(w.reads(), reads);
  log.mock.restore();
  assert.equal(w.attention.expire().events, 2);
});

test('an unread event that went leaves the unread list at once, and a pruned reply never returns as unread after a restart', async (t) => {
  const w = await seeded(t);
  const unreadOf = async (account: string) =>
    (await w.attention.snapshot(account, 'a')).unread.map(
      (event) => JSON.parse(event.messageKey)[0],
    );
  assert.deepEqual(await unreadOf('two'), ['old', 'unknown']);
  w.attention.expire();
  assert.deepEqual(await unreadOf('two'), ['unknown']);
  w.restart();
  assert.deepEqual(
    await unreadOf('two'),
    ['unknown'],
    'the transcript still holds the old reply; it is not indexed again',
  );
  assert.deepEqual(w.events(), ['a:edge', 'a:fresh', 'a:unknown', 'b:b-fresh']);
  assert.deepEqual(w.attention.expire(), { events: 0, reads: 0, more: false });
});

test('a clock that cannot be trusted deletes nothing', async (t) => {
  const w = await seeded(t);
  for (const bad of [Number.NaN, 0, -1, 1.5]) {
    w.clock.now = bad;
    assert.deepEqual(w.attention.expire(), { events: 0, reads: 0, more: false });
  }
  assert.equal(w.events().length, 6);
});
