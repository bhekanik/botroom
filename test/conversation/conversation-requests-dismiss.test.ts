import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { ConversationRequests } from '../../server/conversation/conversation-requests.ts';

function setup(t: test.TestContext) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Assist.',
    provider: 'test',
    model: 'test',
  });
  store.addChat('desk-1', bot.id, 'PA');
  const requests = new ConversationRequests(store, {
    privacy: {
      chatAudience: () => new Set(['owner']),
      ownsBot: () => true,
      isGroupChat: () => false,
    },
    policy: {
      decide: () => ({ decision: 'allow' }),
    },
  });
  const seedPending = (id: string, question: string, updated: number) => {
    store.db
      .prepare(
        `INSERT INTO conversation_requests(id,chatId,account,requestKey,fingerprint,runId,question,status,revision,sourceEntryId,created,updated,metadataJson)
         VALUES (?,?,?,?,?,?,?,?,1,'1',?,?,'{}')`,
      )
      .run(
        id,
        'desk-1',
        'owner',
        `key-${id}`,
        `fp-${id}`,
        'run-1',
        question,
        'pending',
        updated,
        updated,
      );
  };
  return { store, requests, seedPending };
}

test('ConversationRequests.dismiss withdraws a pending question idempotently and rejects unknown ids', (t) => {
  const { store, requests, seedPending } = setup(t);
  seedPending('req-1', 'Should I proceed with the booking?', Date.now());

  const first = requests.dismiss('desk-1', 'owner', 'conversation-req-1');
  assert.deepEqual(first, { id: 'req-1', status: 'withdrawn', dismissed: true });

  const row = store.db
    .prepare('SELECT status, revision, lastResolution FROM conversation_requests WHERE id=?')
    .get('req-1') as { status: string; revision: number; lastResolution: string };
  assert.equal(row.status, 'withdrawn');
  assert.equal(row.revision, 2);
  assert.equal(row.lastResolution, 'dismissed_by_person');

  const second = requests.dismiss('desk-1', 'owner', 'req-1');
  assert.deepEqual(second, { id: 'req-1', status: 'withdrawn', dismissed: false });

  assert.throws(
    () => requests.dismiss('desk-1', 'owner', 'missing-id'),
    /not in this conversation/,
  );
});

test('ConversationRequests.expire withdraws pending questions older than maxAgeDays and keeps fresh ones', (t) => {
  const { store, requests, seedPending } = setup(t);
  const now = Date.now();
  seedPending('stale-1', 'Old question about a past flight?', now - 10 * 86_400_000);
  seedPending('fresh-1', 'Recent question about today?', now - 2 * 86_400_000);

  assert.equal(requests.expire(7), 1);

  const statuses = store.db
    .prepare('SELECT id, status, lastResolution FROM conversation_requests ORDER BY id')
    .all() as { id: string; status: string; lastResolution: string | null }[];
  assert.deepEqual(
    statuses.map((row) => ({ ...row })),
    [
      { id: 'fresh-1', status: 'pending', lastResolution: null },
      { id: 'stale-1', status: 'withdrawn', lastResolution: 'expired' },
    ],
  );
});
