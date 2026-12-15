import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCitations } from '../../server/conversation/record/citations.ts';
import {
  JOURNAL_RETENTION_DAYS,
  journalPrunedAt,
  prunedWords,
  sweepJournal,
} from '../../server/store/index.ts';
import { Store } from '../../server/store/store.ts';
import type { TestContext } from 'node:test';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T12:00:00Z');

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const add = (chatId: string, text: string, ageDays: number) => {
    const row = store.journalAppend(
      chatId,
      'message',
      { text, role: 'person' },
      { authorKind: 'person' },
    );
    store.db
      .prepare('UPDATE journal_entries SET createdAt=? WHERE id=?')
      .run(NOW - ageDays * DAY, row.id);
    return row.id;
  };
  const ids = (chatId: string) =>
    (
      store.db
        .prepare('SELECT id FROM journal_entries WHERE chatId=? ORDER BY seq')
        .all(chatId) as {
        id: string;
      }[]
    ).map((row) => row.id);
  const indexed = (id: string) =>
    (
      store.db.prepare('SELECT COUNT(*) AS n FROM journal_fts WHERE entry_id=?').get(id) as {
        n: number;
      }
    ).n;
  return { store, add, ids, indexed };
}

test('the sweep removes entries past the window, keeps the rest and each chat’s newest, and takes the text out of the search index', (t) => {
  const { store, add, ids, indexed } = fixture(t);
  const old = add('chat-a', 'The vault code is walnut', JOURNAL_RETENTION_DAYS + 5);
  const edge = add('chat-a', 'Just inside the window', JOURNAL_RETENTION_DAYS - 1);
  const newest = add('chat-a', 'The latest message', 1);
  const lone = add('chat-b', 'Only message, very old', JOURNAL_RETENTION_DAYS + 400);
  assert.equal(indexed(old), 1);

  for (const now of [Number.NaN, -5])
    assert.equal(sweepJournal(store.db, { now }).pruned, 0, 'a bad clock removes nothing');
  const result = sweepJournal(store.db, { now: NOW });

  assert.equal(result.pruned, 1);
  assert.equal(result.more, false);
  assert.equal(sweepJournal(store.db, { now: NOW }).pruned, 0, 'a second run removes nothing');
  assert.deepEqual(ids('chat-a'), [edge, newest]);
  assert.deepEqual(ids('chat-b'), [lone], 'a chat’s newest entry stays however old it is');
  assert.equal(indexed(old), 0, 'the removed text is out of the search index');
  assert.equal(indexed(edge), 1);
  assert.equal(journalPrunedAt(store.db, 'chat-a', old), NOW);
  assert.equal(journalPrunedAt(store.db, 'chat-b', old), null, 'a tombstone belongs to its chat');
  assert.deepEqual(
    Object.keys(store.db.prepare('SELECT * FROM journal_pruned').get() as object).sort(),
    ['chatId', 'id', 'prunedAt'],
    'a tombstone keeps the id and nothing else',
  );
  assert.equal(
    store.journalAppend('chat-a', 'message', { text: 'next' }, { authorKind: 'person' }).seq,
    4,
    'sequence numbers never repeat',
  );
});

test('a run is bounded, says when more are due, and the next run goes on', (t) => {
  const { store, add, ids } = fixture(t);
  for (let i = 0; i < 7; i++) add('chat-a', `old ${i}`, JOURNAL_RETENTION_DAYS + 10 + i);
  add('chat-a', 'new', 0);
  const first = sweepJournal(store.db, { now: NOW, batch: 2, maxBatches: 2 });
  assert.deepEqual([first.pruned, first.more], [4, true]);
  assert.equal(ids('chat-a').length, 4);
  const rest = sweepJournal(store.db, { now: NOW, batch: 2, maxBatches: 10 });
  assert.deepEqual([rest.pruned, rest.more], [3, false]);
  assert.equal(ids('chat-a').length, 1);
  const logged: string[] = [];
  add('chat-c', 'old', JOURNAL_RETENTION_DAYS + 3);
  add('chat-c', 'new', 0);
  sweepJournal(store.db, { now: NOW, log: (line) => logged.push(line) });
  assert.match(logged[0]!, /Journal retention: removed 1 entries older than 365 days\./);
});

test('a citation into a removed entry says it was removed, not that it never existed', (t) => {
  const { store, add } = fixture(t);
  const old = add('chat-a', 'Old words', JOURNAL_RETENTION_DAYS + 5);
  add('chat-a', 'New words', 0);
  const citations = createCitations({
    store,
    compactions: { coveringRuns: () => new Map(), latestRecorded: () => null },
  });
  assert.ok(citations.original('chat-a', old));
  sweepJournal(store.db, { now: NOW });
  assert.equal(citations.original('chat-a', old), null);
  assert.equal(citations.missing('chat-a', old).message, prunedWords(NOW));
  assert.match(citations.missing('chat-a', old).message, /removed on 2026-11-25/);
  assert.match(citations.missing('chat-a', 'never-was').message, /No entry of this conversation/);
  assert.match(citations.missing('chat-b', old).message, /No entry of this conversation/);
});
