import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Automation } from '../../server/work/schedules/automation.ts';
import { SettingCards } from '../../server/conversation/setting-cards.ts';
import { ReminderRequests } from '../../server/work/reminder-requests.ts';
import type { TestContext } from 'node:test';

function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Assistant',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  store.addChat('one', bot.id, 'One');
  store.addChat('two', bot.id, 'Two');
  const automation = new Automation(store, async () => {});
  let cards = new SettingCards(store, automation);
  t.after(async () => {
    await automation.close();
    store.close();
  });
  return {
    store,
    automation,
    get cards() {
      return cards;
    },
    restart: () => {
      cards = new SettingCards(store, automation);
    },
  };
}
const request = {
  chatId: 'one',
  requestId: 'task-one',
  schedule: { prompt: 'Brush my teeth', time: '08:00' },
};

test('a missing-timezone card survives service recreation and saves/continues into exactly one approval, not an active task', (t) => {
  const f = fixture(t);
  const card = f.cards.request(request);
  assert.equal(f.store.settings().timezone, null);
  assert.equal(f.automation.proposals().length, 0);
  assert.equal(card.status, 'pending');
  assert.equal(card.schedule!.time, '08:00');
  f.restart();
  assert.equal(f.cards.list('one')[0]!.id, card.id);
  assert.deepEqual(f.cards.list('two'), []);
  assert.throws(() => f.cards.answer({ id: card.id, chatId: 'two', timezone: 'UTC' }));
  for (const timezone of ['', {}, 'Not/A_Real_Zone', 'constructor'])
    assert.throws(() => f.cards.answer({ id: card.id, chatId: 'one', timezone }));
  assert.equal(f.store.settings().timezone, null);
  assert.equal(f.cards.list('one')[0]!.status, 'pending');
  assert.equal(f.automation.proposals().length, 0);
  const result = f.cards.answer({ id: card.id, chatId: 'one', timezone: 'Europe/London' });
  assert.equal(result.status, 'answered');
  assert.equal(f.store.settings().timezone, 'Europe/London');
  assert.equal(f.automation.list().length, 0);
  assert.deepEqual(f.automation.proposals()[0]!.spec, {
    type: 'daily',
    time: '08:00',
    timezone: 'Europe/London',
  });
  assert.equal(f.automation.proposals()[0]!.prompt, 'Brush my teeth');
  assert.ok(Number.isFinite(f.automation.proposals()[0]!.proposedAt));
  assert.equal(result.proposalId, f.automation.proposals()[0]!.id);
  assert.equal(
    f.cards.answer({ id: card.id, chatId: 'one', timezone: 'Europe/London' }).proposalId,
    result.proposalId,
  );
  assert.equal(f.automation.proposals().length, 1);
  assert.throws(() => f.cards.answer({ id: card.id, chatId: 'one', timezone: 'Asia/Tokyo' }));
  assert.equal(f.store.settings().timezone, 'Europe/London');
});

test('a stale card cannot overwrite a newer setting, but owner can explicitly continue with the saved zone', (t) => {
  const f = fixture(t);
  const card = f.cards.request(request);
  f.store.setTimezone('Asia/Tokyo');
  assert.throws(
    () => f.cards.answer({ id: card.id, chatId: 'one', timezone: 'Europe/London' }),
    /changed/i,
  );
  assert.equal(f.store.settings().timezone, 'Asia/Tokyo');
  assert.equal(f.automation.proposals().length, 0);
  f.cards.answer({ id: card.id, chatId: 'one', timezone: 'Asia/Tokyo' });
  assert.equal(f.automation.proposals()[0]!.spec.timezone, 'Asia/Tokyo');
});

test('failure preparing the approval rolls back setting, audit and answer together', (t) => {
  const f = fixture(t);
  const card = f.cards.request(request);
  for (let n = 0; n < 20; n++)
    f.automation.propose({
      chatId: 'two',
      prompt: `Task ${n}`,
      spec: { type: 'interval', minutes: 5 },
    });
  const before = f.store.activity().length;
  assert.throws(() => f.cards.answer({ id: card.id, chatId: 'one', timezone: 'UTC' }), /pending/i);
  assert.equal(f.store.settings().timezone, null);
  assert.equal(f.cards.list('one')[0]!.status, 'pending');
  assert.equal(f.store.activity().length, before);
  assert.equal(f.automation.proposals().length, 20);
});

test('a card that Stop or cancel closed takes no late answer, and a cancel replayed after Stop still cancels the reminder', (t) => {
  const f = fixture(t);
  const reminders = new ReminderRequests(f.store, f.automation);
  const cards = new SettingCards(f.store, f.automation, { reminders });
  const run = f.store.beginRun('one', 'remind me')!;
  reminders.record(run, 'remind me to shower everyday at 7am', 'owner');
  const status = () =>
    (
      f.store.db.prepare('SELECT status FROM reminder_requests WHERE runId=?').get(run.id) as {
        status: string;
      }
    ).status;
  const card = cards.request({
    chatId: 'one',
    requestId: 'reminder-card',
    schedule: { prompt: 'Reminder: shower', time: '07:00' },
    reminderRequestId: run.id,
  });
  cards.cancelChat('one');
  assert.equal(cards.list('one')[0]!.status, 'cancelled');
  assert.equal(status(), 'pending');
  assert.throws(() => cards.answer({ id: card.id, chatId: 'one', timezone: 'UTC' }));
  assert.deepEqual(cards.cancel({ id: card.id, chatId: 'one' }), { cancelled: true });
  assert.equal(status(), 'cancelled');
  const closed = cards.request(request);
  cards.cancel({ id: closed.id, chatId: 'one' });
  assert.throws(() => cards.answer({ id: closed.id, chatId: 'one', timezone: 'UTC' }));
  assert.equal(f.store.settings().timezone, null);
  assert.equal(f.automation.proposals().length, 0);
});
