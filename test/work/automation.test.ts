import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Automation, nextOccurrence } from '../../server/work/schedules/automation.ts';
import type { ScheduleSpec } from '../../server/work/index.ts';

type Submitted = Parameters<ConstructorParameters<typeof Automation>[1]>;
type DecidesWithoutAccount = Automation & {
  decide(id: string, approved: boolean): ReturnType<Automation['decide']>;
};

const iso = (ms: number | null) => new Date(ms!).toISOString();
const daily = (time: string, timezone: string): ScheduleSpec => ({ type: 'daily', time, timezone });
test('a daily time the clocks skip runs at the first valid minute after the gap, and fall-back still runs once (N5)', () => {
  const spring = nextOccurrence(
    daily('02:30', 'America/New_York'),
    Date.parse('2026-03-08T05:00:00Z'),
  );
  assert.equal(iso(spring), '2026-03-08T07:00:00.000Z');
  assert.equal(
    iso(nextOccurrence(daily('02:30', 'America/New_York'), spring!, '2026-03-08')),
    '2026-03-09T06:30:00.000Z',
  );
  assert.equal(
    iso(nextOccurrence(daily('02:30', 'America/New_York'), Date.parse('2026-03-08T07:30:00Z'), '')),
    '2026-03-09T06:30:00.000Z',
  );
  assert.equal(
    iso(nextOccurrence(daily('02:15', 'Australia/Lord_Howe'), Date.parse('2026-10-03T14:00:00Z'))),
    '2026-10-03T15:30:00.000Z',
  );
  assert.equal(
    iso(nextOccurrence(daily('00:30', 'America/Santiago'), Date.parse('2026-09-06T00:00:00Z'))),
    '2026-09-06T04:00:00.000Z',
  );
  const first = nextOccurrence(
    daily('01:30', 'America/New_York'),
    Date.parse('2026-11-01T00:00:00Z'),
  );
  assert.equal(iso(first), '2026-11-01T05:30:00.000Z');
  const fall = nextOccurrence(
    daily('01:30', 'America/New_York'),
    Date.parse('2026-11-01T05:30:00Z'),
    '2026-11-01',
  );
  assert.equal(iso(fall), '2026-11-02T06:30:00.000Z');
});

test('schedule occurrences survive submit failure and retry with the same request identity', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Scheduled',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Daily');
  let now = Date.parse('2026-11-02T10:00:00Z');
  const requests: Submitted[] = [];
  let fail = true;
  const automation = new Automation(
    store,
    async (...args) => {
      requests.push(args);
      if (fail) throw new Error('client disconnected after durable submit');
      return { id: 'submission' };
    },
    { now: () => now },
  );
  t.after(async () => {
    await automation.close();
    store.close();
  });
  automation.create({
    chatId: 'chat',
    prompt: 'Read only',
    spec: { type: 'interval', minutes: 5 },
  });
  now += 300_001;
  await automation.tick();
  fail = false;
  await automation.tick();
  await automation.tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[0]![2], requests[1]![2]);
  assert.equal(
    store.db.prepare('SELECT status FROM schedule_occurrences').get()!.status,
    'submitted',
  );
  assert.equal(automation.list()[0]!.nextDue, now + 300_000);
});

test('old missed schedules are not replayed as an external mutation backlog', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Skipped',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Daily');
  let now = Date.parse('2026-11-02T10:00:00Z');
  let calls = 0;
  const automation = new Automation(
    store,
    async () => {
      calls++;
    },
    { now: () => now },
  );
  t.after(async () => {
    await automation.close();
    store.close();
  });
  automation.create({ chatId: 'chat', prompt: 'Read', spec: { type: 'interval', minutes: 5 } });
  now += 2 * 86400_000;
  await automation.tick();
  assert.equal(calls, 0);
  assert.equal(store.db.prepare('SELECT status FROM schedule_occurrences').get()!.status, 'missed');
});

test('a bot proposal never activates without the person’s decision, is approved once, and cannot be approved after a denial or after its time passed', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Proposal',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Task');
  let now = Date.parse('2026-11-03T10:00:00Z');
  const automation = new Automation(store, async () => {}, {
    now: () => now,
  }) as DecidesWithoutAccount;
  t.after(async () => {
    await automation.close();
    store.close();
  });
  const proposal = automation.propose({
    chatId: 'chat',
    prompt: 'Read status',
    spec: { type: 'interval', minutes: 5 },
  });
  assert.equal(automation.list().length, 0);
  assert.equal(automation.decide(proposal.id, true).approved, true);
  assert.throws(() => automation.decide(proposal.id, true), /not found/);
  assert.equal(automation.list().length, 1);
  const denied = automation.propose({
    chatId: 'chat',
    prompt: 'Do not run',
    spec: { type: 'interval', minutes: 5 },
  });
  automation.decide(denied.id, false);
  assert.throws(() => automation.decide(denied.id, true), /not found/);
  const expired = automation.propose({
    chatId: 'chat',
    prompt: 'Too late',
    spec: { type: 'once', at: '2026-11-03T11:00:00Z' },
  });
  now += 2 * 3600000;
  assert.throws(() => automation.decide(expired.id, true), /future occurrence/);
  assert.equal(automation.list().length, 1);
});

test('daily bot proposals use the configured workspace timezone, not a model guess, and freeze it for approval', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Timezone',
    instructions: 'Help',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Task');
  const automation = new Automation(store, async () => {}) as DecidesWithoutAccount;
  t.after(async () => {
    await automation.close();
    store.close();
  });
  assert.throws(
    () =>
      automation.propose({
        chatId: 'chat',
        prompt: 'Remind me',
        spec: { type: 'daily', time: '08:00', timezone: 'America/New_York' },
      }),
    /workspace timezone/i,
  );
  assert.equal(automation.proposals().length, 0);
  store.setTimezone('Europe/London');
  const proposal = automation.propose({
    chatId: 'chat',
    prompt: 'Remind me',
    spec: { type: 'daily', time: '08:00', timezone: 'America/New_York' },
  });
  assert.equal(automation.proposals()[0]!.spec.timezone, 'Europe/London');
  assert.match(proposal.notice, /in this conversation/);
  store.setTimezone('Asia/Tokyo');
  automation.decide(proposal.id, true);
  assert.equal(
    automation.list()[0]!.spec.timezone,
    'Europe/London',
    'approval must not silently change the displayed timezone',
  );
  assert.equal(automation.proposals({ history: true })[0]!.status, 'approved');
});

test('busy schedules retain at most one catch-up and cannot starve another schedule', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Backlog',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('busy-chat', bot.id, 'Busy');
  store.addChat('free-chat', bot.id, 'Free');
  let now = Date.parse('2026-11-02T10:00:00Z');
  let busy = true;
  const delivered: { chatId: string; requestId: string }[] = [];
  const automation = new Automation(
    store,
    async (chatId, _prompt, requestId) => {
      if (chatId === 'busy-chat' && busy) throw new Error('Already working');
      delivered.push({ chatId, requestId });
    },
    { now: () => now },
  );
  t.after(async () => {
    await automation.close();
    store.close();
  });
  automation.create({
    chatId: 'busy-chat',
    prompt: 'Busy',
    spec: { type: 'interval', minutes: 5 },
  });
  automation.create({
    chatId: 'free-chat',
    prompt: 'Free',
    spec: { type: 'interval', minutes: 5 },
  });
  for (let i = 0; i < 25; i++) {
    now += 300001;
    await automation.tick();
  }
  assert.equal(delivered.filter((d) => d.chatId === 'free-chat').length, 25);
  assert.equal(
    store.db.prepare("SELECT COUNT(*) AS n FROM schedule_occurrences WHERE status='pending'").get()!
      .n,
    1,
  );
  busy = false;
  await automation.tick();
  await automation.tick();
  assert.equal(delivered.filter((d) => d.chatId === 'busy-chat').length, 1);
});

test('a retried confirm whose spec keys come in another order returns the first schedule, and a failed create keeps its request id free (F4)', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Retry',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Task');
  const automation = new Automation(store, async () => {});
  t.after(async () => {
    await automation.close();
    store.close();
  });
  const input = {
    chatId: 'chat',
    prompt: 'Check the build',
    spec: { type: 'interval', minutes: 60 },
  };
  const first = automation.createOnce(input, {}, 'req-aaaaaaaa');
  const again = automation.createOnce(
    { ...input, spec: { minutes: 60, type: 'interval' } },
    {},
    'req-aaaaaaaa',
  );
  assert.deepEqual([again.replayed, again.schedule.id], [true, first.schedule.id]);
  assert.throws(
    () =>
      automation.createOnce(
        { ...input, spec: { type: 'once', at: '2001-01-01T00:00:00Z' } },
        {},
        'req-bbbbbbbb',
      ),
    /future occurrence/,
  );
  assert.equal(
    automation.createOnce(input, {}, 'req-bbbbbbbb').replayed,
    false,
    'the failed create did not burn its id',
  );
});

test('a paused, removed or no-longer-authorised schedule does not run its waiting occurrence (SM-013, SM-014)', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Stop',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Daily');
  let now = Date.parse('2026-11-02T10:00:00Z');
  const sent: Submitted[] = [];
  const automation = new Automation(
    store,
    async (...args) => {
      sent.push(args);
    },
    { now: () => now },
  );
  t.after(async () => {
    await automation.close();
    store.close();
  });
  const queue = () => {
    now += 300_001;
    automation.db
      .prepare("INSERT INTO schedule_occurrences VALUES (?,?,?,'pending',NULL)")
      .run(`o-${now}`, schedule.id, now);
  };
  const schedule = automation.create({
    chatId: 'chat',
    prompt: 'Read only',
    spec: { type: 'interval', minutes: 5 },
  });
  queue();
  automation.setEnabled(schedule.id, false);
  queue();
  automation.setState(schedule.id, null);
  assert.deepEqual(
    store.db
      .prepare('SELECT status FROM schedule_occurrences ORDER BY due')
      .all()
      .map((r) => r.status),
    ['cancelled', 'cancelled'],
  );
  await automation.tick();
  assert.equal(sent.length, 0);
  const live = automation.create({
    chatId: 'chat',
    prompt: 'Read only',
    spec: { type: 'interval', minutes: 5 },
  });
  automation.db
    .prepare("INSERT INTO schedule_occurrences VALUES ('late',?,?,'pending',NULL)")
    .run(live.id, now);
  automation.mayRun = () => false;
  await automation.tick();
  assert.equal(
    store.db.prepare("SELECT status FROM schedule_occurrences WHERE id='late'").get()!.status,
    'blocked',
  );
  assert.equal(sent.length, 0);
});

test('restoring a removed watch checks the watch it restores, and refuses a revoked account or another kind of schedule', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Watcher',
    instructions: 'Read',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Inbox');
  const automation = new Automation(store, async () => ({ id: 'submission' }));
  t.after(async () => {
    await automation.close();
    store.close();
  });
  const checked: unknown[] = [];
  automation.checkArrivalWatch = (_chatId, spec) => {
    checked.push(spec);
  };
  const watch = {
    type: 'arrival_watch',
    source: { tool: 'mail_search', args: { accountId: `mail_${'a'.repeat(43)}` } },
    label: 'me@example.com',
    everyMinutes: 15,
  };
  store.db
    .prepare(
      "INSERT INTO schedules(id,botId,chatId,prompt,spec,nextDue,enabled,lastDay) VALUES ('watch',?,'chat','Watch mail',?,NULL,0,'')",
    )
    .run(bot.id, JSON.stringify(watch));
  automation.setState('watch', null);
  assert.throws(
    () =>
      automation.setState('watch', {
        prompt: 'Watch mail',
        spec: { type: 'interval', minutes: 30 },
        enabled: true,
      }),
    /Pause or remove this watch/,
  );
  assert.deepEqual(checked, [watch]);
  const trashed = store.db.prepare('SELECT * FROM schedule_trash').all();
  automation.checkArrivalWatch = () => {
    throw new Error('The account was disconnected.');
  };
  assert.throws(
    () => automation.setState('watch', { prompt: 'Watch mail', spec: watch, enabled: true }),
    /account was disconnected/,
  );
  assert.deepEqual(automation.list(), [], 'a watch whose account is gone is not restored');
  assert.deepEqual(store.db.prepare('SELECT * FROM schedule_trash').all(), trashed);
});
