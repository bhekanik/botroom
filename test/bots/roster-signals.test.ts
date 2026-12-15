import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterSignals } from '../../server/bots/index.ts';

const bots = [
  { id: 'pa', name: 'PA' },
  { id: 'chef', name: 'Chef' },
  { id: 'guest', name: 'Guest', access: { groupOnly: true } },
];
const chats = [
  { id: 'pa-desk', botId: 'pa', kind: 'desk' },
  { id: 'chef-desk', botId: 'chef', kind: 'desk' },
  { id: 'chef-handoff', botId: 'chef', kind: null },
  { id: 'chef-group', botId: 'chef', kind: 'group', groupId: 'home' },
  { id: 'guest-group', botId: 'guest', kind: 'group', groupId: 'home' },
];
const groups = [{ id: 'home' }];
const ask = (chatId: string, target: string, at: number | null = 1) => ({
  chatId,
  kind: 'input',
  target,
  at,
});
const failed = (chatId: string, target: string, at = 1) => ({
  chatId,
  kind: 'failure',
  target,
  at,
});
const reply = (chatId: string, id: number) => ({
  chatId,
  kind: 'result',
  target: `received-${id}`,
  eventId: id,
  at: id,
});
const signals = (items: Parameters<typeof rosterSignals>[0]['items'], more = {}) =>
  rosterSignals({ items, chats, bots, groups, ...more });

test('a row shows its most urgent state in words, opens at its oldest ask, and its number covers all that waits', () => {
  const rows = signals([
    reply('pa-desk', 5),
    failed('pa-desk', 'work-status', 1),
    ask('pa-desk', 'intent-a', 2),
    ask('pa-desk', 'policy-b', 9),
    ask('pa-desk', 'schedule-c', null),
  ]);
  assert.deepEqual(rows.bots.get('pa'), {
    signal: 'approval',
    waiting: {
      label: 'Needs your approval · 4 waiting',
      count: 4,
      chatId: 'pa-desk',
      card: 'intent-a',
    },
  });
  assert.equal(rows.count, 4);
});

test('every kind of ask has its own words on the row of its bot', () => {
  for (const [target, signal, label, card = target] of [
    ['approval-1', 'approval', 'Needs your approval'],
    ['policy-1', 'approval', 'Needs your approval'],
    ['skill-1', 'approval', 'Needs you to review a skill'],
    ['schedule-1', 'approval', 'Needs you to confirm a schedule'],
    ['schedule-change-1', 'approval', 'Needs you to confirm a schedule'],
    ['intent-1', 'input', 'Needs your answer'],
    ['setting-1', 'input', 'Needs a setting from you'],
    ['credential-1', 'input', 'Needs a credential from you'],
    ['constraint-1', 'input', 'Needs you to decide a rule'],
    ['setup-pa', 'input', 'Needs you to finish setting up', 'setup'],
  ] as const) {
    const row = signals([ask('pa-desk', target)]).bots.get('pa');
    assert.deepEqual(row, {
      signal,
      waiting: { label, count: 1, chatId: 'pa-desk', card },
    });
  }
});

test('a hand-off between bots waits on the row of the bot that asks, and the row opens that thread', () => {
  const asks = signals([ask('chef-handoff', 'policy-1')]);
  assert.deepEqual(asks.bots.get('chef')?.waiting, {
    label: 'Needs your approval',
    count: 1,
    chatId: 'chef-handoff',
    card: 'policy-1',
  });
  const failure = signals([failed('chef-handoff', 'received-4'), reply('chef-desk', 9)]);
  assert.deepEqual(failure.bots.get('chef')?.waiting, {
    label: 'Couldn’t finish',
    count: 1,
    chatId: 'chef-handoff',
    card: 'received-4',
  });
  assert.equal(signals([reply('chef-handoff', 4)]).bots.get('chef'), undefined);
});

test('a group row carries the decision, the question and the failure of its bots, and no bot row does', () => {
  const decision = signals([ask('chef-group', 'policy-1')]);
  assert.deepEqual(decision.groups.get('home'), {
    signal: 'approval',
    waiting: {
      label: 'Chef needs your approval',
      count: 1,
      chatId: 'chef-group',
      card: null,
    },
  });
  assert.equal(decision.bots.size, 0);
  const asked = signals([
    {
      chatId: 'guest-group',
      kind: 'escalation',
      target: 'escalation-3',
      groupId: 'home',
      reply: 'guest-group:4:0',
      at: 1,
    },
    failed('chef-group', 'received-8', 2),
  ]);
  assert.deepEqual(asked.groups.get('home'), {
    signal: 'input',
    waiting: {
      label: 'Guest asks you · 2 waiting',
      count: 2,
      chatId: 'guest-group',
      card: 'guest-group:4:0',
    },
  });
  assert.equal(
    signals([failed('chef-group', 'work-status')]).groups.get('home')?.waiting?.label,
    'Chef couldn’t finish',
  );
});

test('the count is the sum of the rows, whatever waits and wherever it waits', () => {
  const rows = signals([
    ask('pa-desk', 'intent-a'),
    ask('pa-desk', 'intent-a'),
    ask('chef-handoff', 'approval-b'),
    ask('chef-group', 'policy-c'),
    failed('chef-desk', 'job-d'),
    failed('gone', 'work-status'),
    reply('pa-desk', 3),
    {
      chatId: 'chef-group',
      kind: 'escalation',
      target: 'escalation-1',
      groupId: 'left',
      reply: 'x',
    },
    {
      chatId: 'chef-group',
      kind: 'escalation',
      target: 'escalation-2',
      groupId: 'home',
      reply: 'chef-group:1:0',
    },
  ]);
  const shown = [...rows.bots.values(), ...rows.groups.values()].reduce(
    (sum, row) => sum + (row.waiting?.count ?? 0),
    0,
  );
  assert.equal(shown, 5);
  assert.equal(rows.count, shown);
  assert.equal(rows.groups.get('home')?.waiting?.count, 2);
  assert.equal(signals([ask('chef-group', 'policy-1')], { groups: [] }).count, 0);
});

test('a failure in the bot’s conversation opens at the first unread reply, and alone it opens at the status line', () => {
  const card = (items: Parameters<typeof signals>[0]) =>
    signals(items).bots.get('pa')?.waiting?.card;
  assert.equal(card([failed('pa-desk', 'received-4')]), null);
  assert.equal(card([failed('pa-desk', 'work-status'), reply('pa-desk', 2)]), null);
  assert.equal(card([failed('pa-desk', 'work-status')]), 'work-status');
  assert.equal(card([failed('pa-desk', 'job-9')]), 'work-status');
  assert.equal(
    signals([failed('pa-desk', 'job-9')]).bots.get('pa')?.waiting?.label,
    'A computer task didn’t finish',
  );
});

test('a failed row gives the bot’s own reason while it is the same failure, and an unread reply alone has no words', () => {
  const named = [
    {
      id: 'pa',
      name: 'PA',
      activity: {
        state: 'failed',
        chatId: 'pa-desk',
        label: 'Couldn’t finish · the provider was busy',
      },
    },
  ];
  const rows = signals([failed('pa-desk', 'received-4')], { bots: named });
  assert.equal(rows.bots.get('pa')?.waiting?.label, 'Couldn’t finish · the provider was busy');
  assert.deepEqual(signals([reply('pa-desk', 4)]).bots.get('pa'), {
    signal: 'reply',
    waiting: null,
  });
});
