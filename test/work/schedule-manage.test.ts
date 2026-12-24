import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Automation } from '../../server/work/schedules/automation.ts';
import { Requesters } from '../../server/conversation/turn/requesters.ts';
import type { TestContext } from 'node:test';
import type { ScheduleSubmit } from '../../server/work/schedules/schedule-records.ts';

const LONDON = 'Europe/London';
const weekdays = (time: string) => ({
  type: 'weekly',
  days: [1, 2, 3, 4, 5],
  time,
  timezone: LONDON,
});

function setup(
  t: TestContext,
  {
    submit = async () => {},
  }: { submit?: (...args: Parameters<ScheduleSubmit>) => Promise<unknown> } = {},
) {
  const store = new Store(':memory:');
  let now = Date.parse('2026-11-05T10:00:00Z');
  const automation = new Automation(store, (...args) => submit(...args), { now: () => now });
  automation.requesters = new Requesters(store.db);
  const bot = store.createBot({
    name: 'Planner',
    instructions: 'Plan',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Plans');
  t.after(async () => {
    await automation.close();
    store.close();
  });
  return {
    store,
    automation,
    bot,
    at: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('an edit made while a due occurrence waits cancels it, and an edited prompt is the one that runs', async (t) => {
  let release!: (value?: unknown) => void;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const submitted: string[] = [];
  const { automation, advance } = setup(t, {
    submit: async (chatId, text) => {
      submitted.push(text);
      if (submitted.length === 1) await gate;
    },
  });
  automation.create(
    { chatId: 'chat', prompt: 'First', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true },
  );
  advance(1);
  const second = automation.create(
    { chatId: 'chat', prompt: 'Second', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true },
  );
  advance(1);
  const third = automation.create(
    { chatId: 'chat', prompt: 'Third', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true },
  );
  advance(300_001);
  const ticking = automation.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(submitted.length, 1);
  automation.setState(second.id, { prompt: 'Second', spec: weekdays('09:00'), enabled: true });
  automation.setState(third.id, {
    prompt: 'Third, reworded',
    spec: { type: 'interval', minutes: 5 },
    enabled: true,
  });
  release();
  await ticking;
  assert.deepEqual(
    submitted.map((text) => text.split('\n')[1]),
    ['First', 'Third, reworded'],
  );
});

test('a bot’s proposed changes change nothing until the person they run as approves, then apply together', (t) => {
  const { automation, store } = setup(t);
  const daily = automation.create(
    {
      chatId: 'chat',
      prompt: 'Daily check',
      spec: { type: 'daily', time: '07:30', timezone: LONDON },
    },
    { reviewed: true, account: 'owner' },
  );
  const watchA = automation.create(
    { chatId: 'chat', prompt: 'Watch A', spec: { type: 'daily', time: '09:00', timezone: LONDON } },
    { reviewed: true, account: 'owner' },
  );
  const watchB = automation.create(
    { chatId: 'chat', prompt: 'Watch B', spec: { type: 'daily', time: '09:00', timezone: LONDON } },
    { reviewed: true, account: 'owner' },
  );
  const lead = store.createBot({
    name: 'Lead',
    instructions: 'Coordinate',
    provider: 'test',
    model: 'test',
  });
  store.addChat('lead-chat', lead.id, 'Coordination');
  const fold = [
    { scheduleId: daily.id, action: 'edit', prompt: 'Daily check, including A and B' },
    { scheduleId: watchA.id, action: 'delete' },
    { scheduleId: watchB.id, action: 'delete' },
  ];
  const card = automation.proposeChanges({
    chatId: 'lead-chat',
    requestKey: 'task-1',
    account: 'owner',
    changes: fold,
  });
  assert.equal(card.status, 'pending');
  assert.equal(automation.list().length, 3, 'nothing changes on proposal');
  assert.equal(
    automation.proposeChanges({
      chatId: 'lead-chat',
      requestKey: 'task-1',
      account: 'owner',
      changes: fold,
    }).id,
    card.id,
  );
  assert.throws(
    () =>
      automation.proposeChanges({
        chatId: 'lead-chat',
        requestKey: 'task-1',
        account: 'owner',
        changes: fold.slice(0, 1),
      }),
    /differ/,
  );
  assert.throws(
    () => automation.decideChanges({ id: card.id, approved: true, account: 'account:other' }),
    (error: { status?: number }) => error.status === 403,
  );
  const applied = automation.decideChanges({ id: card.id, approved: true, account: 'owner' });
  assert.equal(applied.status, 'applied');
  assert.deepEqual(
    automation.list().map((s) => s.prompt),
    ['Daily check, including A and B'],
  );
  assert.equal(
    automation.decideChanges({ id: card.id, approved: true, account: 'owner' }).status,
    'applied',
  );
  assert.throws(
    () => automation.decideChanges({ id: card.id, approved: false, account: 'owner' }),
    /already answered/,
  );
});

test('approving changes to a schedule that changed since applies none of them and settles the card as stale', (t) => {
  const { automation, store } = setup(t);
  const a = automation.create(
    { chatId: 'chat', prompt: 'A', spec: { type: 'interval', minutes: 30 } },
    { reviewed: true, account: 'owner' },
  );
  const b = automation.create(
    { chatId: 'chat', prompt: 'B', spec: { type: 'interval', minutes: 30 } },
    { reviewed: true, account: 'owner' },
  );
  const card = automation.proposeChanges({
    chatId: 'chat',
    requestKey: 'task-2',
    account: 'owner',
    changes: [
      { scheduleId: a.id, action: 'pause' },
      { scheduleId: b.id, action: 'delete' },
    ],
  });
  automation.setState(b.id, {
    prompt: 'B, edited by hand',
    spec: { type: 'interval', minutes: 30 },
    enabled: true,
  });
  assert.throws(
    () => automation.decideChanges({ id: card.id, approved: true, account: 'owner' }),
    (error: { status?: number }) => error.status === 409,
  );
  assert.deepEqual(
    automation
      .list()
      .map((s) => [s.prompt, s.enabled])
      .sort(),
    [
      ['A', 1],
      ['B, edited by hand', 1],
    ],
    'the pause did not apply on its own',
  );
  assert.equal(
    (
      store.db.prepare('SELECT status FROM schedule_changes WHERE id=?').get(card.id) as {
        status: string;
      }
    ).status,
    'stale',
  );
  assert.throws(
    () => automation.decideChanges({ id: card.id, approved: true, account: 'owner' }),
    /changed after this was proposed/,
  );
});

test('a bot edit keeps the attached script, and undo of an added script removes it', (t) => {
  const { automation } = setup(t);
  const plain = { type: 'daily', time: '09:00', timezone: LONDON };
  const { id } = automation.create(
    { chatId: 'chat', prompt: 'Check', spec: plain },
    { reviewed: true, account: 'owner' },
  );
  const before = automation.state(id)!;
  const edit = (spec: Record<string, unknown>) =>
    automation.applyChanges(automation.prepareChanges([{ scheduleId: id, action: 'edit', spec }]), {
      actor: 'bot',
      reviewed: true,
    });
  edit({ ...plain, script: { name: 'check' } });
  edit({ ...plain, time: '10:00' });
  assert.deepEqual(automation.state(id)?.spec, {
    ...plain,
    time: '10:00',
    script: { name: 'check' },
  });
  automation.setState(id, before);
  assert.deepEqual(automation.state(id)?.spec, plain);
});
