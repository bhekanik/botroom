import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  HEARTBEAT_LIMITS,
  HEARTBEAT_START_TOOLS,
  HeartbeatStore,
  createHeartbeatRunner,
  fingerprintSnapshot,
  nextAllowedAt,
  normalizeQuietWindows,
  type QuietWindow,
} from '../../server/work/index.ts';
import { Policy, heartbeatAllows, initiativeAllows } from '../../server/policy/index.ts';
import { decideConnectionWrite } from '../../server/policy/connection-writes.ts';

function memoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE bots (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL,
    provider TEXT NOT NULL, model TEXT NOT NULL, created INTEGER NOT NULL
  )`);
  db.prepare('INSERT INTO bots VALUES (?, ?, ?, ?, ?, ?)').run(
    'pa',
    'PA',
    'Own daily orientation and open loops.',
    'openai',
    'gpt-5',
    1,
  );
  db.prepare('INSERT INTO bots VALUES (?, ?, ?, ?, ?, ?)').run(
    'spec',
    'Specialist',
    'On-demand specialist.',
    'openai',
    'gpt-5',
    1,
  );
  for (const id of ['a', 'b', 'c', 'd', 'dormant-bot'])
    db.prepare('INSERT INTO bots VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      id,
      'Job.',
      'openai',
      'gpt-5',
      1,
    );
  return db;
}

test('quiet windows shift overnight daily and cross-day weekly Sabbath beats with zero LLM calls', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-11T20:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  const workspaceWindows: QuietWindow[] = [
    { kind: 'daily', start: '22:30', end: '07:00', label: 'Sleep' },
    { kind: 'weekly', startDay: 5, start: '17:00', endDay: 6, end: '19:00', label: 'Sabbath' },
  ];
  store.setQuietHours('owner', workspaceWindows);
  store.configure('pa', 'owner', {
    intervalMinutes: 30,
    nextBeatAt: clock,
    quietWindows: [{ kind: 'daily', start: '19:00', end: '21:00', label: 'Family' }],
    reason: 'Monitor inbox',
  });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');

  let modelCalls = 0;
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async () => {
      modelCalls++;
      return { deskChatId: 'desk-1', taskChatId: 'task-1', runId: 'run-1', text: 'SILENT_OK' };
    },
    deliver: async () => {},
    botInfo: () => ({ id: 'pa', name: 'PA', instructions: 'PA', payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: () => ({
      botName: 'PA',
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [{ id: 'pa', name: 'PA' }],
      fingerprint: 'fp-1',
    }),
    closing: () => false,
    now: () => clock,
  });

  await runner.tick();
  assert.equal(modelCalls, 0);
  assert.equal(store.recentRuns('owner', 'pa').length, 0);
  const shifted = store.get('pa')!.nextBeatAt!;
  assert.equal(new Date(shifted).toISOString(), '2026-12-12T21:00:00.000Z');

  const outside = nextAllowedAt(
    Date.parse('2026-12-14T10:00:00Z'),
    normalizeQuietWindows(workspaceWindows),
    [],
    'UTC',
  );
  assert.equal(outside, Date.parse('2026-12-14T10:00:00Z'));
});

test('a new time zone moves the next morning check with it, and the check is told which quiet hours are in force', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T12:00:00Z');
  let zone = 'Africa/Johannesburg';
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => zone });
  const night = { kind: 'daily' as const, start: '23:30', end: '06:30' };
  const family = { kind: 'daily' as const, start: '19:00', end: '21:00' };
  store.setQuietHours('owner', [night]);
  store.configure('pa', 'owner', {
    intervalMinutes: 60,
    nextBeatAt: '2026-12-15T06:00:00Z',
    morningTime: '08:00',
    quietWindows: [family],
  });
  const next = () => new Date(store.get('pa')!.nextBeatAt!).toISOString();
  assert.equal(next(), '2026-12-15T06:00:00.000Z');

  const prompts: string[] = [];
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (_who, _title, _requestId, prompt) => {
      prompts.push(prompt);
      return { deskChatId: 'desk-1', taskChatId: 'task-1', runId: 'run-1', text: 'SILENT_OK' };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id, instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 0,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: 'fp-1',
    }),
    closing: () => false,
    now: () => clock,
  });
  zone = 'Europe/London';
  await runner.tick();
  assert.equal(next(), '2026-12-15T08:00:00.000Z');
  assert.equal(prompts.length, 0);

  clock = Date.parse('2026-12-15T07:00:00Z');
  zone = 'Asia/Dubai';
  await runner.tick();
  assert.equal(prompts.length, 1, 'a morning that the move skipped gets its check at once');
  assert.deepEqual(JSON.parse(prompts[0]!.split('\n').at(-1)!).quietHours, {
    fromPerson: [night],
    yours: [family],
  });

  zone = 'America/New_York';
  await runner.tick();
  store.configure('pa', 'owner', { nextBeatAt: '2026-12-17T13:00:00Z' });
  zone = 'Asia/Hong_Kong';
  await runner.tick();
  assert.equal(next(), '2026-12-17T00:00:00.000Z', 'a far move east keeps the local day');
  zone = 'America/New_York';
  await runner.tick();
  assert.equal(next(), '2026-12-17T13:00:00.000Z', 'a far move west keeps the local day');

  zone = 'Asia/Hong_Kong';
  await runner.tick();
  zone = 'Europe/London';
  store.setQuietHours('owner', [night]);
  await runner.tick();
  assert.equal(
    next(),
    '2026-12-17T08:00:00.000Z',
    'quiet hours saved before the next tick follow the new time zone first',
  );

  store.setPaused('pa', 'owner', true);
  zone = 'America/New_York';
  await runner.tick();
  store.setPaused('pa', 'owner', false);
  assert.equal(next(), '2026-12-17T13:00:00.000Z', 'a paused bot resumes at its new morning');
});

test('orientation seeds existing bots once, clamps cadence, enforces CAS agenda, and skips no-delta periodic ticks', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T09:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });

  const seeded = store.seedOrientation([
    { id: 'pa', account: 'owner' },
    { id: 'spec', account: 'owner' },
  ]);
  assert.equal(seeded, 2);
  assert.equal(
    store.seedOrientation([
      { id: 'pa', account: 'owner' },
      { id: 'spec', account: 'owner' },
    ]),
    0,
  );

  const clamped = store.configure('pa', 'owner', {
    intervalMinutes: 1,
    agenda: 'Check open loops',
    reason: 'Active follow-up',
  });
  assert.equal(clamped.intervalMinutes, HEARTBEAT_LIMITS.minIntervalMinutes);
  assert.equal(clamped.agendaRevision, 2);
  assert.throws(
    () =>
      store.configure('pa', 'owner', {
        agenda: 'Stale write',
        expectedAgendaRevision: 1,
      }),
    /agenda changed/i,
  );

  store.configure('pa', 'owner', {
    intervalMinutes: 30,
    agenda: '',
    reason: 'Idle sweep',
  });
  const stableFp = fingerprintSnapshot({ open: 0 });
  store.recordSettlement('pa', 'owner', {
    verdict: 'no_change',
    summary: null,
    fingerprint: stableFp,
  });

  clock += 31 * 60_000;
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');

  const calledBots: string[] = [];
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (who) => {
      calledBots.push(who.botId);
      return { deskChatId: 'desk-1', taskChatId: 'task-1', runId: 'run-2', text: 'SILENT_OK' };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id.toUpperCase(), instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id.toUpperCase(),
      openWorkCount: 0,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [
        { id: 'pa', name: 'PA' },
        { id: 'spec', name: 'Specialist' },
      ],
      fingerprint: stableFp,
    }),
    closing: () => false,
    now: () => clock,
  });

  await runner.tick();
  assert.deepEqual(calledBots, ['spec']);
  assert.equal(store.recentRuns('owner', 'pa').length, 0);
  assert.equal(store.recentRuns('owner', 'spec').length, 1);
  assert.equal(store.get('pa')!.intervalMinutes, HEARTBEAT_LIMITS.defaultIntervalMinutes);
  assert.equal(store.get('spec')!.orientationDone, true);
  assert.equal(store.get('spec')!.state, 'dormant');
});

test('structured outcomes suppress repeats via dedupe cooldown, park on quota, and auto-pause after 8 failures', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.configure('pa', 'owner', { intervalMinutes: 30, agenda: 'Watch bills', reason: 'Bills' });

  const delivered: string[] = [];
  let seq = 0;
  let failMessage: string | null = null;
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (_who, _title, _reqId, _prompt, onTaskChat) => {
      seq++;
      onTaskChat('desk-1', `task-${seq}`);
      if (failMessage) throw new Error(failMessage);
      const runId = `run-${seq}`;
      store.saveOutcome({
        runId,
        verdict: 'notify',
        summary: 'Levy invoice is due Friday.',
        dedupeKey: 'levy-friday',
        cooldownMinutes: 240,
        nextIntervalMinutes: 30,
        nextBeatAt: null,
        reason: 'Tracking levy',
      });
      return {
        deskChatId: 'desk-1',
        taskChatId: `task-${seq}`,
        runId,
        text: 'Levy invoice is due Friday.',
      };
    },
    deliver: async (_id, _who, content) => {
      delivered.push(content);
    },
    botInfo: () => ({ id: 'pa', name: 'PA', instructions: 'PA', payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: () => ({
      botName: 'PA',
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [{ id: 'pa', name: 'PA' }],
      fingerprint: `fp-${seq}`,
    }),
    closing: () => false,
    now: () => clock,
  });

  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');
  await runner.tick();
  assert.equal(delivered.length, 1);
  assert.equal(store.isHeartbeatTask('task-1'), true);

  clock += 35 * 60_000;
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');
  await runner.tick();
  assert.equal(delivered.length, 1);

  failMessage = '429 rate limit exceeded, retry after 900s';
  clock += 24 * 3_600_000;
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');
  await runner.tick();
  assert.equal(store.get('pa')!.quotaHoldUntil, clock + 900_000);
  assert.equal(store.get('pa')!.state, 'active');

  failMessage = 'upstream socket reset';
  for (let i = 0; i < HEARTBEAT_LIMITS.maxConsecutiveFailures; i++) {
    clock += 24 * 3_600_000;
    db.prepare('UPDATE bot_heartbeats SET nextBeatAt=?, quotaHoldUntil=NULL WHERE botId=?').run(
      clock,
      'pa',
    );
    await runner.tick();
  }
  assert.equal(store.get('pa')!.state, 'auto_paused');
  assert.equal(store.get('pa')!.consecutiveFailures, HEARTBEAT_LIMITS.maxConsecutiveFailures);
});

test('heartbeat policy unlocks reversible own-account prep while blocking external sends, attendees, and personal computer', () => {
  assert.equal(initiativeAllows('mail_search'), true);
  assert.equal(initiativeAllows('gmail_create_draft'), false);
  assert.equal(initiativeAllows('work_watch'), false);

  assert.equal(heartbeatAllows('mail_search'), true);
  assert.equal(heartbeatAllows('work_watch'), true);
  assert.equal(heartbeatAllows('set_heartbeat'), true);
  assert.equal(heartbeatAllows('heartbeat_outcome'), true);
  assert.equal(heartbeatAllows('remember'), true);
  assert.equal(heartbeatAllows('save_to_library'), true);
  assert.equal(heartbeatAllows('gmail_create_draft'), true);
  assert.equal(heartbeatAllows('google_calendar_create_event'), true);
  assert.equal(heartbeatAllows('todoist_create_task'), true);

  assert.equal(heartbeatAllows('gmail_send'), false);
  assert.equal(heartbeatAllows('computer_run'), false);
  assert.equal(heartbeatAllows('native_agent'), false);
  assert.equal(heartbeatAllows('change_setting'), false);

  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE chats (id TEXT PRIMARY KEY, botId TEXT NOT NULL)`);
  db.prepare('INSERT INTO chats VALUES (?, ?)').run('task-hb', 'pa');
  const policy = new Policy({
    db,
    chat: (id: string) => ({ id, botId: 'pa' }),
    bots: () => [],
  } as unknown as ConstructorParameters<typeof Policy>[0]);
  policy.owns = () => true;

  const draft = decideConnectionWrite(policy, {
    name: 'gmail_create_draft',
    args: { to: 'someone@example.com', subject: 'Draft', body: 'Hello' },
    review: {
      words: 'Draft email',
      title: 'Draft email',
      reason: 'Draft reply',
      destination: 'Gmail',
    },
    chatId: 'task-hb',
    botId: 'pa',
    account: 'owner',
    principals: ['pa'],
    rootRunId: 'root-hb',
    trust: {
      initiative: true,
      heartbeat: true,
      unattended: true,
      labels: { confidentiality: 'private', integrity: 'trusted' },
    },
    requestKey: 'k1',
    deadline: Date.now() + 60_000,
  });
  assert.equal(draft.decision, 'allow');

  const externalCal = decideConnectionWrite(policy, {
    name: 'google_calendar_create_event',
    args: { summary: 'Meet', attendees: ['guest@example.com'] },
    review: {
      words: 'Create event',
      title: 'Create event',
      reason: 'Private hold',
      destination: 'Google Calendar',
    },
    chatId: 'task-hb',
    botId: 'pa',
    account: 'owner',
    principals: ['pa'],
    rootRunId: 'root-hb',
    trust: {
      initiative: true,
      heartbeat: true,
      unattended: true,
      labels: { confidentiality: 'private', integrity: 'trusted' },
    },
    requestKey: 'k2',
    deadline: Date.now() + 60_000,
  });
  assert.equal(externalCal.decision, 'deny');

  const secretDraft = decideConnectionWrite(policy, {
    name: 'gmail_create_draft',
    args: { to: 'someone@example.com', subject: 'Secret', body: 'pw' },
    review: {
      words: 'Draft email',
      title: 'Draft email',
      reason: 'Draft reply',
      destination: 'Gmail',
    },
    chatId: 'task-hb',
    botId: 'pa',
    account: 'owner',
    principals: ['pa'],
    rootRunId: 'root-hb',
    trust: {
      initiative: true,
      heartbeat: true,
      unattended: true,
      labels: { confidentiality: 'secret', integrity: 'trusted' },
    },
    requestKey: 'k3',
    deadline: Date.now() + 60_000,
  });
  assert.equal(secretDraft.decision, 'deny');
});

test('setBotQuietHours preserves dormant state, beat-time set_heartbeat survives settlement, and morning trigger fires after sleep', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T06:59:30Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });

  const exactEnd = nextAllowedAt(
    clock,
    normalizeQuietWindows([{ kind: 'daily', start: '23:00', end: '07:00', label: 'Sleep' }]),
    [],
    'UTC',
  );
  assert.equal(exactEnd, Date.parse('2026-12-14T07:00:00Z'));

  store.ensure('spec', 'owner');
  const quietUpdated = store.setBotQuietHours('spec', 'owner', [
    { kind: 'daily', start: '12:00', end: '13:00', label: 'Lunch' },
  ]);
  assert.equal(quietUpdated.state, 'dormant');
  assert.equal(quietUpdated.orientationDone, false);
  assert.equal(quietUpdated.quietWindows.length, 1);

  clock = Date.parse('2026-12-14T08:00:00Z');
  store.configure('pa', 'owner', {
    intervalMinutes: 60,
    morningTime: '08:00',
    agenda: 'Morning sweep',
  });
  db.prepare('UPDATE bot_heartbeats SET lastBeatAt=?, nextBeatAt=? WHERE botId=?').run(
    Date.parse('2026-12-13T23:30:00Z'),
    clock,
    'pa',
  );

  const seenPrompts: string[] = [];
  const customNext = Date.parse('2026-12-14T11:30:00Z');
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (_who, _title, _reqId, prompt) => {
      seenPrompts.push(prompt);
      clock += 1000;
      store.configure('pa', 'owner', {
        intervalMinutes: 45,
        nextBeatAt: customNext,
        reason: 'Waiting for noon report',
      });
      store.saveOutcome({
        runId: 'run-morning',
        verdict: 'no_change',
        summary: null,
        dedupeKey: null,
        cooldownMinutes: null,
        nextIntervalMinutes: null,
        nextBeatAt: null,
        reason: null,
      });
      return { deskChatId: 'desk-1', taskChatId: 'task-m', runId: 'run-morning', text: '' };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: 'PA', instructions: 'PA', payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: () => ({
      botName: 'PA',
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [{ id: 'pa', name: 'PA' }],
      fingerprint: 'fp-m',
    }),
    closing: () => false,
    now: () => clock,
  });

  await runner.tick();
  assert.equal(seenPrompts.length, 1);
  assert.match(seenPrompts[0]!, /Daily planning check \(morning\)/);
  const after = store.get('pa')!;
  assert.equal(after.intervalMinutes, HEARTBEAT_LIMITS.defaultIntervalMinutes);
  assert.equal(after.nextBeatAt, customNext);
  assert.equal(after.consecutiveSilent, 0);
});

test('review regressions: nextBeatAt clamps, single active run, live pause check, read-only getOrDefault, owner quiet isolation, and narrowed writes', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });

  assert.equal(store.getOrDefault('ghost', 'owner').state, 'dormant');
  assert.equal(store.row('ghost'), null);

  const clampedPast = store.configure('a', 'owner', {
    intervalMinutes: 15,
    nextBeatAt: 1,
    agenda: 'Track',
  });
  assert.equal(clampedPast.nextBeatAt, clock + HEARTBEAT_LIMITS.minIntervalMinutes * 60_000);

  const clampedFar = store.configure('a', 'owner', {
    nextBeatAt: clock + 30 * 24 * 3_600_000,
  });
  assert.equal(clampedFar.nextBeatAt, clock + HEARTBEAT_LIMITS.maxIntervalMinutes * 60_000);

  store.setBotQuietHours('a', 'owner', [
    { kind: 'daily', start: '23:00', end: '07:00', label: 'Owner Sleep' },
  ]);
  store.configure('a', 'owner', { quietWindows: [] });
  assert.equal(store.get('a')!.quietWindows.length, 1);
  assert.equal(store.get('a')!.botQuietWindows.length, 0);

  store.ensure('dormant-bot', 'owner');
  store.setPaused('dormant-bot', 'owner', true);
  assert.equal(store.setPaused('dormant-bot', 'owner', false).state, 'dormant');

  store.setQuietHours('owner', [
    { kind: 'weekly', startDay: 0, start: '00:00', endDay: 6, end: '24:00', label: 'All week' },
  ]);
  assert.equal(store.get('a')!.nextBeatAt, null);
  store.setQuietHours('owner', []);
  assert.ok(store.get('a')!.nextBeatAt !== null && store.get('a')!.nextBeatAt! > clock);

  store.configure('b', 'owner', { intervalMinutes: 30, agenda: 'Second bot' });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId IN (?,?)').run(clock, 'a', 'b');

  let releaseA!: () => void;
  const aRunning = new Promise<void>((resolve) => {
    releaseA = resolve;
  });
  const ran: string[] = [];
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (who) => {
      ran.push(who.botId);
      if (who.botId === 'a') {
        store.setPaused('b', 'owner', true);
        await aRunning;
      }
      return {
        deskChatId: 'd',
        taskChatId: `t-${who.botId}`,
        runId: `r-${who.botId}`,
        text: 'SILENT_OK',
      };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id.toUpperCase(), instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: `fp-${id}`,
    }),
    closing: () => false,
    now: () => clock,
  });

  const tickPromise = runner.tick();
  const concurrentManual = await runner.runNow('a', 'owner');
  assert.equal(concurrentManual.ran, false);
  assert.match(concurrentManual.reason ?? '', /already running/i);
  releaseA();
  await tickPromise;
  assert.deepEqual(ran, ['a']);

  assert.equal(heartbeatAllows('google_calendar_update_event'), false);
  assert.equal(heartbeatAllows('github_create_issue'), false);
  assert.equal(heartbeatAllows('google_calendar_create_event'), true);
  assert.equal(heartbeatAllows('gmail_create_draft'), true);
});

test('re-review regressions: same-tick dormancy/deferral, two-step auto_paused guard, deferred quiet delivery, auto-pause alert, and quota parsing', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });

  store.configure('a', 'owner', { intervalMinutes: 30, agenda: 'Orchestrate' });
  store.configure('b', 'owner', { intervalMinutes: 30, agenda: 'Follow' });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId IN (?,?)').run(clock, 'a', 'b');

  const ran: string[] = [];
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (who) => {
      ran.push(who.botId);
      if (who.botId === 'a') {
        store.configure('b', 'owner', { dormant: true, isSibling: true });
      }
      return {
        deskChatId: 'd',
        taskChatId: `t-${who.botId}`,
        runId: `r-${who.botId}`,
        text: 'SILENT_OK',
      };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id, instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: `fp-${id}`,
    }),
    closing: () => false,
    now: () => clock,
  });
  await runner.tick();
  assert.deepEqual(ran, ['a']);

  ran.length = 0;
  clock += 24 * 3_600_000;
  store.configure('b', 'owner', { intervalMinutes: 30, agenda: 'Follow' });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock - 1000, 'a');
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'b');
  const postponeRunner = createHeartbeatRunner({
    store,
    runHeartbeat: async (who) => {
      ran.push(who.botId);
      if (who.botId === 'a') {
        store.configure('b', 'owner', { nextBeatAt: clock + 60 * 60_000, isSibling: true });
      }
      return {
        deskChatId: 'd',
        taskChatId: `tp-${who.botId}`,
        runId: `rp-${who.botId}`,
        text: 'SILENT_OK',
      };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id, instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 1,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: `fpp-${id}`,
    }),
    closing: () => false,
    now: () => clock,
  });
  await postponeRunner.tick();
  assert.deepEqual(ran, ['a']);
  store.configure('b', 'owner', { dormant: true });

  for (let i = 0; i < HEARTBEAT_LIMITS.maxConsecutiveFailures; i++) {
    store.recordFailure('a', 'owner', 'provider error');
  }
  assert.equal(store.get('a')!.state, 'auto_paused');
  store.configure('a', 'owner', { dormant: true, isSibling: true });
  assert.equal(store.get('a')!.state, 'auto_paused');
  store.configure('a', 'owner', { intervalMinutes: 30, isSibling: true });
  assert.equal(store.get('a')!.state, 'auto_paused');

  const alerts: string[] = [];
  let failCount = 0;
  store.configure('c', 'owner', { intervalMinutes: 15, agenda: 'Watch' });
  const failRunner = createHeartbeatRunner({
    store,
    runHeartbeat: async () => {
      failCount++;
      if (failCount === 1) throw new Error('429 rate limit retry after 30 seconds');
      if (failCount === 2) throw new Error('429 rate limit retry in 500ms');
      throw new Error('upstream timeout 502');
    },
    deliver: async (_id, _who, content) => {
      alerts.push(content);
    },
    botInfo: (id) => ({ id, name: 'BotC', instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 0,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: 'fp-c',
    }),
    closing: () => false,
    now: () => clock,
  });

  await failRunner.runNow('c', 'owner');
  assert.equal(store.get('c')!.quotaHoldUntil, clock + 60_000);
  clock += 120_000;
  await failRunner.runNow('c', 'owner');
  assert.equal(store.get('c')!.quotaHoldUntil, clock + 60 * 60_000);

  store.setPaused('c', 'owner', false);
  for (let i = 0; i < HEARTBEAT_LIMITS.maxConsecutiveFailures + 1; i++) {
    clock += 1000;
    await failRunner.runNow('c', 'owner');
  }
  assert.equal(store.get('c')!.state, 'auto_paused');
  assert.equal(alerts.length, 1);

  clock = Date.parse('2026-12-14T22:05:00Z');
  store.setQuietHours('owner', [{ kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' }]);
  store.configure('d', 'owner', { intervalMinutes: 60, agenda: '' });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'd');
  const dDelivered: string[] = [];
  let dCalls = 0;
  const quietRunner = createHeartbeatRunner({
    store,
    runHeartbeat: async () => {
      dCalls++;
      if (dCalls === 1) {
        clock = Date.parse('2026-12-14T22:06:00Z');
      }
      store.saveOutcome({
        runId: `run-d-${dCalls}`,
        verdict: 'notify',
        summary: 'Morning deadline item',
        dedupeKey: null,
        cooldownMinutes: null,
        nextIntervalMinutes: null,
        nextBeatAt: null,
        reason: null,
      });
      return {
        deskChatId: 'desk-d',
        taskChatId: `t-d-${dCalls}`,
        runId: `run-d-${dCalls}`,
        text: '',
      };
    },
    deliver: async (_id, _who, content) => {
      dDelivered.push(content);
    },
    botInfo: (id) => ({ id, name: 'BotD', instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 0,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: 'same-fp',
    }),
    closing: () => false,
    now: () => clock,
  });

  clock = Date.parse('2026-12-14T21:59:00Z');
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'd');
  await quietRunner.tick();
  assert.equal(dDelivered.length, 0);
  assert.equal(store.get('d')!.nextBeatAt, Date.parse('2026-12-15T07:00:00Z'));

  clock = Date.parse('2026-12-15T07:00:00Z');
  await quietRunner.tick();
  assert.equal(dCalls, 1);
  assert.equal(dDelivered.length, 1);
});

test('a check starts with the tools its prompt names already offered, so none of them is a lost step', async () => {
  const db = memoryDb();
  const clock = Date.parse('2026-12-14T19:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.configure('pa', 'owner', { intervalMinutes: 60, agenda: 'Sweep the morning.' });
  const offered: (readonly string[])[] = [];
  const runner = createHeartbeatRunner({
    store,
    runHeartbeat: async (_who, _title, _requestId, _prompt, _onTaskChat, startTools) => {
      offered.push(startTools);
      return { deskChatId: 'desk-1', taskChatId: 'task-1', runId: 'run-1', text: 'SILENT_OK' };
    },
    deliver: async () => {},
    botInfo: (id) => ({ id, name: id, instructions: id, payPerUse: false }),
    isDeskBusy: () => false,
    spendBlocked: () => false,
    snapshotOf: (id) => ({
      botName: id,
      openWorkCount: 0,
      staleWorkCount: 0,
      pendingCardsCount: 0,
      recentDeskMessages: 0,
      rosterSummary: [],
      fingerprint: 'fp-1',
    }),
    closing: () => false,
    now: () => clock,
  });

  await runner.runNow('pa', 'owner');
  assert.deepEqual(offered, [HEARTBEAT_START_TOOLS]);
  assert.deepEqual([...HEARTBEAT_START_TOOLS].sort(), [
    'heartbeat_outcome',
    'set_heartbeat',
    'set_responsibility',
    'watch_arrivals',
    'work_open',
    'work_update',
    'work_watch',
  ]);
});
