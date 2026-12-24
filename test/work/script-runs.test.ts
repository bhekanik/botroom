import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ScriptRunStore, scriptRunTransitions } from '../../server/work/index.ts';
import { fake } from '../support/fake.ts';
import type { ScheduleRunRow } from '../../server/work/schedules/schedule-runs.ts';
import type { ScriptRunEvent } from '../../server/work/scripts/script-run-store.ts';
import type { TestContext } from 'node:test';

const DAY = 86_400_000;

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE bots (id TEXT PRIMARY KEY); INSERT INTO bots VALUES ('bot'); CREATE TABLE schedule_runs (requestId TEXT PRIMARY KEY, status TEXT)",
  );
  const clock = { at: 1_000 };
  const runs = new ScriptRunStore(db, { now: () => clock.at });
  const open = (requestId: string) => {
    db.prepare("INSERT INTO schedule_runs VALUES (?,'prepared')").run(requestId);
    return runs.create(
      fake<ScheduleRunRow>({
        requestId,
        scheduleId: 'schedule',
        botId: 'bot',
        deliveryChatId: 'desk',
        taskChatId: `task-${requestId}`,
        account: 'owner',
      }),
      {
        scriptId: 'script',
        name: 'check',
        version: 1,
        code: 'return {};',
        input: {},
        state: { seen: 1 },
        labels: null,
      },
    );
  };
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { db, clock, runs, open, count };
}

test('a run moves only along its declared transitions', (t) => {
  const { runs, open } = setup(t);
  const paths: Record<string, ScriptRunEvent[]> = {
    running: [],
    waiting: ['park'],
    finished: ['finish'],
    failed: ['fail'],
    cancelled: ['cancel'],
  };
  for (const [status, path] of Object.entries(paths))
    for (const event of Object.keys(scriptRunTransitions) as ScriptRunEvent[]) {
      const id = `${status}-${event}`;
      open(id);
      for (const step of path) assert.equal(runs.move(id, step), true);
      const { from, to } = scriptRunTransitions[event];
      const allowed = (from as readonly string[]).includes(status);
      assert.equal(runs.move(id, event), allowed, id);
      assert.equal(runs.get(id)?.status, allowed ? to : status, id);
    }
});

test('the end of a run deletes what it read, and only what it read', (t) => {
  const { runs, open, count } = setup(t);
  for (const id of ['one', 'two']) {
    const row = open(id);
    runs
      .journal(row, (work) => work())
      .record({ id: 1, kind: 'tool', name: 'mail_read', args: '{}', dueAt: null });
    runs.addEvent(row, 'reply', { text: 'private' });
  }
  runs.move('one', 'finish', { resultJson: '{}' });
  assert.equal(runs.get('one')?.code, '');
  assert.equal(runs.get('one')?.stateJson, 'null');
  assert.equal(count('script_calls'), 1);
  assert.equal(count('script_events'), 1);
  assert.equal(runs.get('two')?.code, 'return {};');
});

test('events have limits, and an event is ready only for a script that waits for it', (t) => {
  const { runs, open } = setup(t);
  const row = open('one');
  runs.addEvent(row, 'other', {});
  assert.equal(runs.eventReady('one'), false);
  runs
    .journal(row, (work) => work())
    .record({ id: 1, kind: 'event', name: 'reply', args: '{}', dueAt: 5 });
  assert.equal(runs.eventReady('one'), false);
  runs.addEvent(row, 'reply', {});
  assert.equal(runs.eventReady('one'), true);
  assert.throws(() => runs.addEvent(row, 'reply', { text: 'x'.repeat(17_000) }), /limit/);
  for (let n = 0; n < 98; n++) runs.addEvent(row, 'reply', {});
  assert.throws(() => runs.addEvent(row, 'reply', {}), /already has 100 events/);
});

test('a run whose occurrence stopped is not open, and old ended runs go', (t) => {
  const { db, clock, runs, open, count } = setup(t);
  open('one');
  assert.deepEqual(
    runs.live('bot', 'owner').map((run) => [run.name, run.status]),
    [['check', 'running']],
  );
  db.prepare("UPDATE schedule_runs SET status='cancelled'").run();
  assert.deepEqual(runs.live('bot', 'owner'), []);
  assert.equal(runs.get('one')?.status, 'cancelled');

  clock.at += 15 * DAY;
  open('two');
  assert.equal(runs.get('one'), undefined);
  db.prepare("DELETE FROM bots WHERE id='bot'").run();
  assert.equal(count('script_runs'), 0);
});

test('a run that stopped starts no further step', (t) => {
  const { db, runs, open, count } = setup(t);
  const journal = runs.journal(open('one'), (work) => work());
  journal.record({ id: 1, kind: 'tool', name: 'mail_read', args: '{}', dueAt: null });
  db.prepare("UPDATE schedule_runs SET status='cancelled'").run();
  assert.throws(
    () => journal.record({ id: 2, kind: 'tool', name: 'mail_read', args: '{}', dueAt: null }),
    /stopped/,
  );
  assert.equal(count('script_calls'), 1);
});
