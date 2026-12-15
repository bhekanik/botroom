import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Automation } from '../../server/work/schedules/automation.ts';
import type { TestContext } from 'node:test';

function fixture(t: TestContext) {
  let now = 1_000_000;
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Personal assistant.',
    provider: 'fixture',
    model: 'fixture',
  });
  store.addChat('desk', bot.id, 'Desk');
  const sent: { chatId: string; prompt: string; requestId: string; account: string }[] = [];
  const automation = new Automation(
    store,
    (chatId, prompt, requestId, account) => {
      sent.push({ chatId, prompt, requestId, account });
      return { chatId, prompt, requestId };
    },
    { now: () => now },
  );
  t.after(async () => {
    await automation.close();
    store.close();
  });
  return {
    store,
    bot,
    automation,
    sent,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('a targeted do_not constraint stops a schedule run mechanically', async (t) => {
  const h = fixture(t);
  const schedule = h.automation.create(
    {
      chatId: 'desk',
      prompt: 'Run the wrap-up.',
      spec: { type: 'daily', time: '09:00', timezone: 'Europe/London' },
    },
    { reviewed: true, account: 'owner' },
  );
  h.store.db.prepare('UPDATE schedules SET nextDue=? WHERE id=?').run(h.now(), schedule.id);
  h.automation.suppressedBy = (id) =>
    id === schedule.id ? { id: 'rule-1', text: 'Skip the wrap-up', account: 'owner' } : null;
  await h.automation.tick();
  const occurrence = h.store.db
    .prepare('SELECT status,error FROM schedule_occurrences WHERE scheduleId=?')
    .get(schedule.id) as { status: string; error: string };
  assert.equal(occurrence.status, 'suppressed');
  assert.match(occurrence.error, /Skip the wrap-up/);
  assert.equal(h.sent.length, 0, 'the schedule did not run');
});

test('a stored page-watch schedule is skipped, not listed or run', async (t) => {
  const h = fixture(t);
  h.store.db
    .prepare(
      "INSERT INTO schedules(id,botId,chatId,prompt,spec,nextDue,enabled,lastDay) VALUES ('old',?,'desk','Check the page.',?,NULL,1,'')",
    )
    .run(h.bot.id, JSON.stringify({ type: 'watch', url: 'https://example.com/', everyMinutes: 5 }));
  assert.deepEqual(h.automation.list(), []);
  await h.automation.tick();
});
