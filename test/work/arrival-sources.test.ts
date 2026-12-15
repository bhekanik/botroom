import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TOOL_SINKS, toolEffect } from '../../server/policy/index.ts';
import { arrivalMinimum, normalizeSource } from '../../server/work/arrivals/arrival-source.ts';
import { createArrivalAccess } from '../../server/work/arrivals/arrival-access.ts';
import { migrateInboxWatches } from '../../server/work/arrivals/legacy-inbox-watches.ts';
import { WatchSources } from '../../server/work/arrivals/watch-sources.ts';
import { fake } from '../support/fake.ts';
import type { Policy } from '../../server/policy/index.ts';
import type { Store } from '../../server/store/index.ts';
import type { ArrivalReaders } from '../../server/work/arrivals/arrival-readers.ts';

const ACCOUNT = `mail_${'a'.repeat(43)}`;

test('a tool declares watchable only on a read, and names the reads and arguments it repeats', () => {
  const declared = Object.entries(TOOL_SINKS)
    .filter(([, sink]) => sink.watchable)
    .map(([name]) => name);
  assert.ok(declared.length > 0);
  for (const name of declared) {
    const sink = TOOL_SINKS[name]!;
    assert.ok(['local_read', 'net.read'].includes(sink.sink), `${name} is a read`);
    assert.ok(sink.watchable!.reads.length > 0 && sink.watchable!.args.length > 0);
    for (const read of sink.watchable!.reads)
      assert.equal(toolEffect(read, {}).action, 'inspect', `${name} repeats ${read}, a read`);
  }
});

test('a source must be a watchable read with only the arguments it declares', () => {
  assert.deepEqual(normalizeSource({ tool: 'mail_search', args: { accountId: ACCOUNT } }), {
    tool: 'mail_search',
    args: { accountId: ACCOUNT },
  });
  assert.throws(() => normalizeSource({ tool: 'work_update', args: {} }), /cannot be watched/);
  assert.throws(() => normalizeSource({ tool: 'constructor', args: {} }), /cannot be watched/);
  assert.throws(
    () => normalizeSource({ tool: 'mail_search', args: { accountId: ACCOUNT, freshness: 'x' } }),
    /can fix only/,
  );
  assert.throws(
    () => normalizeSource({ tool: 'mail_search', args: { accountId: 'not-an-account' } }),
    /./,
  );
  assert.deepEqual(
    normalizeSource({ tool: 'ms_todo', args: { list: 'Groceries', status: 'all' } }),
    {
      tool: 'ms_todo',
      args: { list: 'Groceries', status: 'all' },
    },
  );
  assert.throws(() => normalizeSource({ tool: 'ms_todo', args: { status: 'x' } }), /./);
  assert.equal(arrivalMinimum('mail_search'), 1, 'a local read may check every minute');
  assert.equal(arrivalMinimum('calendar_read'), 5);
});

const external = {
  ...TOOL_SINKS,
  web_read: {
    ...TOOL_SINKS.web_read!,
    watchable: {
      reads: ['web_read'],
      args: [],
      route: 'connected_account',
      id: 'items[].id',
      time: null,
    },
  },
} as unknown as typeof TOOL_SINKS;

function access(decision: 'allow' | 'ask') {
  const readers: ArrivalReaders = {
    web_read: { bind: () => 'example.test', read: async () => ({ ids: [], newestAt: null }) },
  };
  return createArrivalAccess({
    store: fake<Pick<Store, 'chat'>>({ chat: () => ({ botId: 'bot', lineage: [] }) }),
    privacy: {
      chatAudience: () => new Set(['owner']),
      isGroupChat: () => false,
      canSendIn: () => true,
    },
    policy: fake<Pick<Policy, 'decide' | 'decideCrossing' | 'recordCrossing'>>({
      decide: () => ({ decision: 'allow' }),
      decideCrossing: () => ({ decision }),
    }),
    readers,
    standingReady: () => {},
    sources: { forItem: () => null },
    item: () => {},
    registry: external,
  });
}
const spec = {
  type: 'arrival_watch' as const,
  source: { tool: 'web_read', args: {} },
  label: 'example.test',
  everyMinutes: 5,
};

test('a watch on an outside service nothing covers is refused with the reason, and one a permission covers is not', () => {
  assert.throws(
    () => access('ask').check('chat', spec, 'owner'),
    /not an account you connected, and no permission covers it/,
  );
  assert.doesNotThrow(() => access('allow').check('chat', spec, 'owner'));
});

test('a watch is refused in a conversation anyone else can read', () => {
  const shared = createArrivalAccess({
    store: fake<Pick<Store, 'chat'>>({ chat: () => ({ botId: 'bot', lineage: [] }) }),
    privacy: {
      chatAudience: () => new Set(['owner', 'guest']),
      isGroupChat: () => false,
      canSendIn: () => true,
    },
    policy: fake<Pick<Policy, 'decide' | 'decideCrossing' | 'recordCrossing'>>({}),
    readers: {},
    standingReady: () => {},
    sources: { forItem: () => null },
    item: () => {},
    registry: external,
  });
  assert.throws(() => shared.check('chat', spec, 'owner'), /own private conversation/);
});

function sources(now: { value: number }, limits = {}) {
  const db = new DatabaseSync(':memory:');
  return new WatchSources(db, { now: () => now.value, limits });
}
const base = {
  workItemId: null,
  botId: 'bot',
  account: 'owner',
  chatId: 'chat',
  tool: 'mail_search',
  everyMinutes: 5,
  args: {},
};

test('ids are salted and hashed, the first read is the baseline and only unseen ids arrive', () => {
  const now = { value: 1_000_000 };
  const store = sources(now);
  const row = store.ensure({ ...base, watchId: 'w1' });
  assert.equal(store.observe(row, { ids: ['id-a', 'id-b'], newestAt: 5 }), null, 'baseline');
  const stored = store.get('w1')!;
  assert.ok(!stored.seenJson.includes('id-a'), 'a raw id is never stored');
  assert.equal(JSON.parse(stored.seenJson).length, 2);
  const arrivals = store.observe(stored, { ids: ['id-a', 'id-b', 'id-c'], newestAt: 9 })!;
  assert.equal(arrivals.count, 1);
  store.admit('w1', arrivals.hashes);
  assert.equal(
    store.observe(store.get('w1')!, { ids: ['id-a', 'id-b', 'id-c'], newestAt: 9 }),
    null,
  );
  const other = store.ensure({ ...base, watchId: 'w2' });
  store.observe(other, { ids: ['id-a', 'id-b'], newestAt: 5 });
  const hashes = new Set(JSON.parse(stored.seenJson) as string[]);
  assert.deepEqual(
    (JSON.parse(store.get('w2')!.seenJson) as string[]).filter((hash) => hashes.has(hash)),
    [],
    'the same item cannot be linked across two watches',
  );
});

test('an arrival that is not admitted stays an arrival, so nothing is dropped', () => {
  const now = { value: 1 };
  const store = sources(now);
  store.observe(store.ensure({ ...base, watchId: 'w' }), { ids: ['x'], newestAt: null });
  assert.equal(store.observe(store.get('w')!, { ids: ['x', 'y'], newestAt: null })!.count, 1);
  assert.equal(store.observe(store.get('w')!, { ids: ['x', 'y'], newestAt: null })!.count, 1);
});

test('seen hashes stop at 500 and keep the newest', () => {
  const now = { value: 1 };
  const store = sources(now);
  store.observe(store.ensure({ ...base, watchId: 'w' }), { ids: [], newestAt: null });
  const ids = Array.from({ length: 600 }, (_, n) => `m${n}`);
  const arrivals = store.observe(store.get('w')!, { ids, newestAt: null })!;
  store.admit('w', arrivals.hashes);
  const kept = store.get('w')!;
  assert.equal(JSON.parse(kept.seenJson).length, 500);
  assert.equal(store.observe(kept, { ids: ids.slice(100), newestAt: null }), null);
  assert.equal(store.observe(kept, { ids: ['m99'], newestAt: null })!.count, 1);
});

test('a bot gets at most 12 wakes an hour across its watches, and the cap is configuration', () => {
  const now = { value: 10_000_000 };
  const store = sources(now);
  const a = store.ensure({ ...base, watchId: 'a' });
  const b = store.ensure({ ...base, watchId: 'b' });
  const other = store.ensure({ ...base, watchId: 'c', botId: 'other-bot' });
  for (let n = 0; n < 12; n++) store.recordWake(n % 2 ? a.watchId : b.watchId, now.value + n);
  assert.equal(store.mayWake(a, now.value + 20), false);
  assert.equal(store.mayWake(other, now.value + 20), true, 'another bot is not held back');
  assert.equal(store.mayWake(a, now.value + 3_600_001 + 11), true, 'an hour later it may wake');
  const tight = sources(now, { wakesPerBotPerHour: 1 });
  const row = tight.ensure({ ...base, watchId: 'd' });
  tight.recordWake(row.watchId, now.value);
  assert.equal(tight.mayWake(row, now.value + 1), false);
});

test('a failed check doubles its wait up to the ceiling and never counts as an arrival', () => {
  const now = { value: 1_000 };
  const store = sources(now);
  const row = store.ensure({ ...base, watchId: 'w' });
  assert.equal(store.failed(row), 1);
  const first = store.get('w')!;
  assert.equal(first.nextCheck - now.value, 15 * 60_000);
  store.failed(first);
  assert.equal(store.get('w')!.nextCheck - now.value, 30 * 60_000);
  for (let n = 0; n < 12; n++) store.failed(store.get('w')!);
  assert.equal(store.get('w')!.nextCheck - now.value, 6 * 3600_000);
  assert.equal(
    store.observe(store.get('w')!, { ids: ['id-a'], newestAt: 5 }),
    null,
    'the first read that works is still the quiet baseline',
  );
  assert.equal(store.observe(store.get('w')!, { ids: ['id-a', 'id-b'], newestAt: 6 })!.count, 1);
});

test('existing inbox watches become arrival watches with their account and cadence, and the old tables go', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE schedules(id TEXT PRIMARY KEY, spec TEXT NOT NULL);
    CREATE TABLE schedule_proposals(id TEXT PRIMARY KEY, spec TEXT NOT NULL);
    CREATE TABLE schedule_trash(id TEXT PRIMARY KEY, row TEXT NOT NULL);
    CREATE TABLE mail_watch_checkpoints(scheduleId TEXT);
    CREATE TABLE mail_watch_health(scheduleId TEXT);`);
  const legacy = JSON.stringify({
    type: 'inbox_watch',
    accountId: ACCOUNT,
    email: 'me@example.test',
    everyMinutes: 15,
  });
  db.prepare('INSERT INTO schedules VALUES (?,?)').run('s', legacy);
  db.prepare('INSERT INTO schedules VALUES (?,?)').run(
    'plain',
    JSON.stringify({ type: 'interval', minutes: 5 }),
  );
  db.prepare('INSERT INTO schedule_proposals VALUES (?,?)').run('p', legacy);
  db.prepare('INSERT INTO schedule_trash VALUES (?,?)').run(
    't',
    JSON.stringify({ id: 't', spec: legacy }),
  );
  assert.equal(migrateInboxWatches(db), 3);
  const moved = JSON.parse(
    (db.prepare("SELECT spec FROM schedules WHERE id='s'").get() as { spec: string }).spec,
  );
  assert.deepEqual(moved, {
    type: 'arrival_watch',
    source: { tool: 'mail_search', args: { accountId: ACCOUNT } },
    label: 'me@example.test',
    everyMinutes: 15,
  });
  assert.equal(
    (db.prepare("SELECT spec FROM schedules WHERE id='plain'").get() as { spec: string }).spec,
    JSON.stringify({ type: 'interval', minutes: 5 }),
  );
  const trashed = JSON.parse(
    (db.prepare('SELECT row FROM schedule_trash').get() as { row: string }).row,
  );
  assert.equal(JSON.parse(trashed.spec).type, 'arrival_watch');
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'mail_watch%'").get()!.n,
    0,
  );
  assert.equal(migrateInboxWatches(db), 0, 'a second run changes nothing');
});

test('resumeForAccount resets backoff failures and schedules matching watches immediately', () => {
  const now = { value: 5_000 };
  const store = sources(now);
  const mailWatch = store.ensure({ ...base, watchId: 'w-mail', tool: 'mail_search' });
  const calWatch = store.ensure({ ...base, watchId: 'w-cal', tool: 'calendar_read' });
  store.failed(mailWatch);
  store.failed(calWatch);
  assert.ok(store.get('w-mail')!.failures > 0);
  assert.ok(store.get('w-mail')!.nextCheck > now.value);
  now.value = 9_000;
  assert.equal(store.resumeForAccount(base.account, ['mail_search']), 1);
  assert.equal(store.get('w-mail')!.failures, 0);
  assert.equal(store.get('w-mail')!.nextCheck, 9_000);
  assert.ok(store.get('w-cal')!.failures > 0);
  assert.equal(store.resumeForAccount(base.account), 2);
  assert.equal(store.get('w-cal')!.failures, 0);
  assert.equal(store.get('w-cal')!.nextCheck, 9_000);
});
