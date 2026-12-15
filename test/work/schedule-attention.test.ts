import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { withoutHandoffTail } from '../../server/work/silent-ok.ts';
import { ScheduleRuns } from '../../server/work/schedules/schedule-runs.ts';

test('only recent delivered replies from the same schedule, owner, chat, audience and revision inform a check', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE chats(id TEXT PRIMARY KEY,botId TEXT); INSERT INTO chats VALUES('desk','pa'),('other','pa')",
  );
  const runs = new ScheduleRuns({ db });
  const base = {
    scheduleId: 'watch',
    account: 'owner',
    scope: 'private',
    scheduleState: 'v1',
    deliveryChatId: 'desk',
    prompt: 'Watch',
    model: {},
  };
  const prepare = (id: string, change = {}) =>
    runs.prepare({ ...base, requestId: id, taskChatId: id, ...change });
  const current = prepare('current');
  const changes = [
    {},
    { account: 'other' },
    { scope: 'group' },
    { scheduleState: 'v2' },
    { deliveryChatId: 'other' },
    { scheduleId: 'other' },
    {},
    {},
  ];
  for (const [i, change] of changes.entries()) {
    const id = String(i);
    prepare(id, change);
    db.prepare('UPDATE schedule_runs SET created=? WHERE requestId=?').run(
      current.created - (i === 7 ? 86400001 : 100),
      id,
    );
    runs.admitted(id, id);
    runs.reply(id, { content: [{ text: 'alert ' + id }], timestamp: current.created - 10 });
    runs.finish(id, i === 6 ? 'quiet' : 'delivered', id, id);
  }
  assert.deepEqual(
    runs.recentReplies(current).map((row) => row.text),
    ['alert 0'],
  );
});

test('drop only a trailing handoff clause and preserve separate warnings and standalone answers', () => {
  const alert = 'Sign back in before the next call.';
  assert.equal(withoutHandoffTail(alert + ' Support has the logs.'), alert);
  assert.equal(
    withoutHandoffTail('Retry the upload, and BackupBot acknowledged it.'),
    'Retry the upload.',
  );
  assert.equal(
    withoutHandoffTail('Meet at 14:30; the booking team acknowledged the change.\nCheck in now.'),
    'Meet at 14:30.\nCheck in now.',
  );
  assert.equal(withoutHandoffTail(alert + '\n\nThe service team acknowledged the issue.'), alert);
  for (const reply of [
    'Support has the logs.',
    alert + ' Support has the logs but needs your approval.',
    alert + ' Support has the logs. Rebook by 11:30.',
    alert + ' The team has not acknowledged it.',
    alert + ' DevBot acknowledged the incident at 12:30.',
  ])
    assert.equal(withoutHandoffTail(reply), reply);
});
