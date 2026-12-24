import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  LIVE_ACTIVITY_LIMIT_MS,
  LIVE_ACTIVITY_REFRESH_MS,
  LIVE_ACTIVITY_SETTLE_MS,
  LiveActivities,
} from '../../server/notifications/live-activities.ts';
import { liveActivityNotification } from '../../server/notifications/apns-payloads.ts';
import { EventBus, LiveUpdates } from '../../server/notifications/index.ts';
import type { LiveActivityWorld } from '../../server/notifications/live-activities.ts';
import type { LiveActivityContent } from '../../server/notifications/apns-payloads.ts';
import type { BotActivity } from '../../server/bots/index.ts';

type Compiled = { compile(): string; headers(): Record<string, unknown> };
type Outcome = 'sent' | 'dead' | 'failed';

const registration = {
  activityId: 'activity-1',
  token: 'ab'.repeat(40),
  environment: 'production' as const,
  botId: 'bot-1',
  chatId: 'chat-1',
  startedAt: 1_800_000_000_000,
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

function world({
  state = 'idle',
  chatId = 'chat-1',
  label = '',
  running = false,
  status = 'completed',
}: {
  state?: BotActivity['state'];
  chatId?: string | null;
  label?: string;
  running?: boolean;
  status?: string;
} = {}): LiveActivityWorld {
  return {
    activity: new Map([
      ['owner', new Map([['bot-1', { state, chatId, label, since: null, needsYou: 0 }]])],
    ]),
    running: new Set(running ? ['chat-1'] : []),
    latestRun: new Map([['chat-1', { status }]]),
  };
}

function setup() {
  const db = new DatabaseSync(':memory:');
  let now = 1_800_000_060_000,
    outcome: Outcome = 'sent',
    signedIn = true;
  const sent: LiveActivityContent[] = [];
  const apns = {
    available: true,
    sessionActive: () => signedIn,
    sendLiveActivity: async (_target: unknown, content: LiveActivityContent) => {
      sent.push(content);
      return outcome;
    },
  };
  const open = () => new LiveActivities({ db, apns, now: () => now });
  const activities = open();
  const observe = async (value: LiveActivityWorld, target = activities) => {
    target.observe(value);
    await flush();
  };
  return {
    db,
    sent,
    activities,
    open,
    observe,
    advance: (ms: number) => (now += ms),
    answer: (value: Outcome) => (outcome = value),
    signOut: () => (signedIn = false),
  };
}

const working = world({ state: 'thinking', label: 'Thinking…', running: true });

test('a finished run ends the activity on the lock screen and forgets it', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  await s.observe(working);
  await s.observe(working);
  assert.deepEqual(
    s.sent.map((item) => [item.phase, item.statusText]),
    [['working', 'Thinking…']],
  );
  await s.observe(world());
  s.advance(LIVE_ACTIVITY_SETTLE_MS);
  await s.observe(world());
  assert.equal(s.sent.at(-1)!.phase, 'done');
  assert.ok(s.sent.at(-1)!.dismissAt);
  assert.equal(s.activities.active, false);
  assert.equal(s.db.prepare('SELECT count(*) n FROM live_activities').get()!.n, 0);
});

test('a short gap between two parts of one request does not end the activity', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  await s.observe(working);
  await s.observe(world());
  s.advance(LIVE_ACTIVITY_SETTLE_MS - 1);
  await s.observe(working);
  s.advance(LIVE_ACTIVITY_SETTLE_MS);
  await s.observe(world());
  assert.equal(
    s.sent.every((item) => item.phase === 'working'),
    true,
  );
  assert.equal(s.activities.active, true);
});

test('a run that ended before the phone registered, or during a restart, still ends', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  const restarted = s.open();
  await s.observe(world(), restarted);
  s.advance(LIVE_ACTIVITY_SETTLE_MS);
  await s.observe(world(), restarted);
  assert.equal(s.sent.at(-1)!.phase, 'done');
});

test('the final state says whether the bot needs the person or did not finish', async () => {
  for (const [value, phase] of [
    [world({ state: 'needs-you', label: 'Needs your approval' }), 'needsYou'],
    [world({ state: 'failed', status: 'failed' }), 'failed'],
    [world({ state: 'needs-you', chatId: 'chat-2' }), 'done'],
  ] as const) {
    const s = setup();
    s.activities.register('owner', 'session', registration);
    await s.observe(value);
    s.advance(LIVE_ACTIVITY_SETTLE_MS);
    await s.observe(value);
    assert.equal(s.sent.at(-1)!.phase, phase);
  }
});

test('work in another conversation does not hide a run that is still going', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  const elsewhere = world({ state: 'working', chatId: 'chat-2', label: 'Other', running: true });
  await s.observe(elsewhere);
  s.advance(LIVE_ACTIVITY_SETTLE_MS);
  await s.observe(elsewhere);
  assert.deepEqual(
    s.sent.map((item) => item.statusText),
    ['Working on your request'],
  );
});

test('a failed ending is sent again, and a dead token is dropped', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  await s.observe(world());
  s.advance(LIVE_ACTIVITY_SETTLE_MS);
  s.answer('failed');
  await s.observe(world());
  await s.observe(world());
  assert.equal(s.sent.length, 1);
  assert.equal(s.activities.active, true);
  s.advance(2000);
  s.answer('dead');
  await s.observe(world());
  assert.equal(s.sent.length, 2);
  assert.equal(s.activities.active, false);
});

test('a quiet run is refreshed before it goes stale, and nothing outlives eight hours', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  await s.observe(working);
  s.advance(LIVE_ACTIVITY_REFRESH_MS);
  await s.observe(working);
  assert.equal(s.sent.length, 2);
  s.advance(LIVE_ACTIVITY_LIMIT_MS);
  await s.observe(working);
  assert.equal(s.sent.length, 2);
  assert.equal(s.activities.active, false);
});

test('signing out dismisses the activity at once, and other accounts cannot touch it', async () => {
  const s = setup();
  s.activities.register('owner', 'session', registration);
  assert.equal(s.activities.register('other', 'session-2', registration), false);
  assert.equal(s.activities.end('other', 'activity-1'), false);
  s.activities.endSession('session');
  await flush();
  assert.ok(s.sent.at(-1)!.dismissAt);
  assert.equal(s.activities.active, false);

  s.activities.register('owner', 'session', registration);
  s.signOut();
  await s.observe(working);
  assert.equal(s.sent.at(-1)!.phase, 'done');
  assert.equal(s.activities.active, false);
});

test('an error while following is logged and never escapes', async () => {
  const s = setup();
  const logs: string[] = [];
  const activities = new LiveActivities({
    db: s.db,
    log: (line) => logs.push(line),
    apns: {
      available: true,
      sessionActive: () => Promise.reject(new Error('access is closed')),
      sendLiveActivity: async () => 'sent',
    },
  });
  activities.register('owner', 'session', registration);
  await s.observe(working, activities);
  assert.deepEqual(logs, ['Live Activity push failed: access is closed']);
});

test('the push matches what ActivityKit decodes', () => {
  const push = liveActivityNotification(
    { phase: 'done', statusText: 'Reply ready', startedAt: 978_307_260_000, dismissAt: 5_000 },
    { topic: 'xyz.planetaryescape.Botroom', now: 1_000 },
  ) as unknown as Compiled;
  assert.deepEqual(JSON.parse(push.compile()), {
    aps: {
      timestamp: 1,
      event: 'end',
      'content-state': { phase: 'done', statusText: 'Reply ready', startedAt: 60 },
      'dismissal-date': 5,
    },
  });
  const headers = push.headers();
  assert.equal(headers['apns-push-type'], 'liveactivity');
  assert.equal(headers['apns-topic'], 'xyz.planetaryescape.Botroom.push-type.liveactivity');
});

test('activity is still reconciled with no app or browser connected', async () => {
  const live = new LiveUpdates(
    new EventBus(),
    () => {
      throw new Error('not started');
    },
    { intervalMs: 1 },
  );
  let reconciled = 0;
  live.reconcile = () => void (reconciled += 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(reconciled, 0);
  live.follow({ active: true, observe() {} });
  await new Promise((resolve) => setTimeout(resolve, 20));
  live.close();
  assert.ok(reconciled > 0);
});
