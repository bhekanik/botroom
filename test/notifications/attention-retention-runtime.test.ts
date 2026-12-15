import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';

const DAY = 86_400_000;
const entry = (id: string, timestamp: number) => ({
  id,
  model: [{ role: 'assistant', content: `Reply ${id}`, timestamp }],
});

test('a start deletes no attention event, and the runtime sweep removes only those past 90 days', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-attention-retention-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const t0 = Date.now(),
    clock = { now: t0 };
  const boot = () => createRuntime(dir, { clock: () => clock.now });

  let runtime = await boot();
  const { store } = runtime;
  const bot = store.createBot({
    name: 'Keeper',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  store.addChat('kept-chat', bot.id, 'Kept');
  runtime.attention.index('kept-chat', {
    entries: [entry('old', t0 - 10 * DAY), entry('fresh', t0)],
  });
  for (const text of ['old', 'fresh'])
    store.journalAppend('kept-chat', 'message', { text }, { authorKind: 'bot' });
  const [oldEvent] = store.db.prepare('SELECT id FROM attention_events ORDER BY id').all() as {
    id: number;
  }[];
  runtime.attention.read('owner', { chatId: 'kept-chat', eventIds: [oldEvent!.id] });
  await runtime.close();

  clock.now = t0 + 85 * DAY;
  runtime = await boot();
  t.after(() => runtime.close());
  const count = (table: string) =>
    (runtime.store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  assert.equal(count('attention_events'), 2, 'nothing goes at start');
  assert.equal(count('attention_reads'), 1);

  const result = runtime.sweepRetention();
  assert.deepEqual(result.attention, { events: 1, reads: 1, more: false });
  assert.deepEqual(
    (
      runtime.store.db
        .prepare("SELECT json_extract(messageKey,'$[0]') AS entry FROM attention_events")
        .all() as { entry: string }[]
    ).map((row) => row.entry),
    ['fresh'],
  );
  assert.equal(count('attention_reads'), 0);
  assert.match(
    (
      runtime.store.db
        .prepare("SELECT text FROM activity WHERE kind='retention' ORDER BY id DESC")
        .get() as { text: string } | undefined
    )?.text ?? '',
    /1 attention event/,
  );

  const journal = runtime.store.db
    .prepare(
      "SELECT seq, payloadJson, hash FROM journal_entries WHERE chatId='kept-chat' ORDER BY seq",
    )
    .all() as { seq: number; payloadJson: string; hash: string }[];
  assert.deepEqual(
    journal.map((row) => row.seq),
    [1, 2],
  );
  for (const row of journal)
    assert.equal(createHash('sha256').update(row.payloadJson).digest('hex'), row.hash);

  assert.deepEqual(runtime.sweepRetention().attention, { events: 0, reads: 0, more: false });
});
