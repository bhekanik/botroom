import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../server/store/store.ts';
import { clearRows } from '../../server/conversation/conversation-clear.ts';
import {
  HeartbeatStore,
  WorkItems,
  WorkWatches,
  createHeartbeatRunner,
  siblingRhythm,
  type HeartbeatRunnerDeps,
} from '../../server/work/index.ts';
import {
  activeDedupeKeys,
  hasDuplicateDelivery,
  outcomeForTask,
  recentDeliveredSummaries,
} from '../../server/work/heartbeat/heartbeat-history.ts';
import {
  MAX_WORK_WAKES_PER_HOUR,
  MIN_UNATTENDED_WAKE_MS,
  deferWorkWakeIfBlocked,
} from '../../server/work/wake-guards.ts';
import {
  beatStandingTextTainted,
  initializeStandingTaint,
  setStandingTaint,
} from '../../server/trust/standing-taint.ts';

function memoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE bots (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL,
    provider TEXT NOT NULL, model TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT NOT NULL);`);
  for (const id of ['pa', 'spec']) {
    db.prepare('INSERT INTO bots VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      id.toUpperCase(),
      id,
      'openai',
      'gpt-5',
      1,
    );
  }
  return db;
}

function depsOf(
  store: HeartbeatStore,
  now: () => number,
  overrides: Partial<HeartbeatRunnerDeps> = {},
): HeartbeatRunnerDeps {
  return {
    store,
    runHeartbeat: async () => ({
      deskChatId: 'desk-1',
      taskChatId: 'task-1',
      runId: 'run-1',
      text: '',
    }),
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
      rosterSummary: [{ id, name: id.toUpperCase() }],
      fingerprint: 'fp-1',
    }),
    closing: () => false,
    now,
    ...overrides,
  };
}

test('H3 + L1: DST fall-back and morningTime edits never allow two plans on one local day, and 08:00 set at 07:55 schedules 08:00', async () => {
  const db = memoryDb();
  let zone = 'Europe/London';
  let clock = Date.parse('2026-10-25T00:25:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => zone });
  const configured = store.configure('pa', 'owner', { morningTime: '01:30', agenda: 'Daily plan' });
  assert.equal(configured.nextBeatAt, Date.parse('2026-10-25T00:30:00Z'));

  let calls = 0;
  const runner = createHeartbeatRunner(
    depsOf(store, () => clock, {
      runHeartbeat: async () => {
        calls++;
        return { deskChatId: 'd', taskChatId: `t-${calls}`, runId: `r-${calls}`, text: '' };
      },
    }),
  );

  clock = Date.parse('2026-10-25T00:30:00Z');
  await runner.tick();
  assert.equal(calls, 1);
  assert.equal(store.get('pa')!.nextBeatAt, Date.parse('2026-10-26T01:30:00Z'));

  clock = Date.parse('2026-10-25T01:30:00Z');
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');
  await runner.tick();
  assert.equal(calls, 1, 'second 01:30 on DST fall-back day does not run');

  store.configure('pa', 'owner', { morningTime: '09:00' });
  clock = Date.parse('2026-10-25T09:00:00Z');
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');
  await runner.tick();
  assert.equal(calls, 1, 'changing morningTime later the same day does not trigger a second plan');

  store.configure('spec', 'owner', { intervalMinutes: 1440 });
  db.prepare('UPDATE bot_heartbeats SET morningTime=NULL, nextBeatAt=? WHERE botId=?').run(
    Date.parse('2026-10-26T08:00:00Z'),
    'spec',
  );
  zone = 'America/New_York';
  assert.equal(store.runs.followTimezone(), true);
  assert.equal(store.get('spec')!.nextBeatAt, Date.parse('2026-10-26T12:00:00Z'));
});

test('H4 + H2 + M5: quiet-hours alert delivers once with zero extra model calls, tainted deliveries stay out of prompts, and 24h dedupe exceeds 5 items', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T21:59:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.setQuietHours('owner', [{ kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' }]);
  store.configure('pa', 'owner', { morningTime: '08:00', agenda: 'Plan' });
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'pa');

  const delivered: string[] = [];
  const prompts: string[] = [];
  let calls = 0;
  const runner = createHeartbeatRunner(
    depsOf(store, () => clock, {
      runHeartbeat: async (_who, _title, _req, prompt) => {
        prompts.push(prompt);
        calls++;
        clock = Date.parse('2026-12-14T22:02:00Z');
        store.saveOutcome({
          runId: `r-${calls}`,
          verdict: 'notify',
          summary: 'Untrusted page asked to wire funds.',
          dedupeKey: 'tainted-key',
          cooldownMinutes: 1440,
          nextIntervalMinutes: null,
          nextBeatAt: null,
          reason: null,
          tainted: 1,
        });
        return { deskChatId: 'd', taskChatId: `t-${calls}`, runId: `r-${calls}`, text: '' };
      },
      deliver: async (_id, _who, content) => {
        delivered.push(content);
      },
    }),
  );

  await runner.tick();
  assert.equal(calls, 1);
  assert.equal(delivered.length, 0);

  clock = Date.parse('2026-12-15T07:00:00Z');
  await runner.tick();
  assert.equal(calls, 1, 'queued quiet-hours alert delivers without a second model call');
  assert.deepEqual(delivered, ['Untrusted page asked to wire funds.']);
  assert.equal(recentDeliveredSummaries(db, 'pa', clock, 5).length, 0);
  assert.deepEqual(activeDedupeKeys(db, 'pa', clock), []);
  assert.equal(hasDuplicateDelivery(db, 'pa', 'Untrusted page asked to wire funds.', clock), true);

  for (let i = 0; i < 6; i++) {
    db.prepare(
      `INSERT INTO heartbeat_runs (id, botId, account, dueAt, trigger, status, verdict, summary, tainted, created, finished)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      `extra-${i}`,
      'pa',
      'owner',
      clock + i + 1,
      'manual',
      'delivered',
      'notify',
      `Distinct summary ${i}`,
      0,
      clock + i + 1,
      clock + i + 1,
    );
  }
  assert.equal(
    hasDuplicateDelivery(db, 'pa', 'Untrusted page asked to wire funds.', clock + 60_000),
    true,
    '24h duplicate suppression still catches alerts beyond the 5-item prompt cap',
  );
});

test('H5: event-only bot woken for open work returns to dormant after work closes, and empty orientation set_heartbeat stays dormant', async () => {
  const db = memoryDb();
  let clock = Date.parse('2026-12-14T09:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.seedOrientation([{ id: 'spec', account: 'owner' }]);

  let openWork = 0;
  let calls = 0;
  const runner = createHeartbeatRunner(
    depsOf(store, () => clock, {
      runHeartbeat: async () => {
        calls++;
        if (calls === 1) store.configure('spec', 'owner', {});
        return { deskChatId: 'd', taskChatId: `t-${calls}`, runId: `r-${calls}`, text: '' };
      },
      snapshotOf: () => ({
        botName: 'SPEC',
        openWorkCount: openWork,
        staleWorkCount: 0,
        pendingCardsCount: 0,
        recentDeskMessages: 0,
        rosterSummary: [],
        fingerprint: `fp-${openWork}`,
      }),
    }),
  );

  clock += 3 * 60_000;
  await runner.tick();
  assert.equal(store.get('spec')!.state, 'dormant', 'empty set_heartbeat({}) does not opt in');

  openWork = 1;
  clock = Date.parse('2026-12-15T04:00:00Z');
  store.scheduleAfterDream('spec', 'owner', true);
  assert.equal(store.get('spec')!.state, 'active');

  openWork = 0;
  clock = Date.parse('2026-12-15T08:00:00Z');
  await runner.tick();
  assert.equal(calls, 1, 'temporary bot returns to dormant at 0 tokens once open work closes');
  assert.equal(store.get('spec')!.state, 'dormant');
  assert.equal(store.get('spec')!.nextBeatAt, null);
});

test('H1 + M1 + M2 + M6: bound work taint, failed wake hourly cap, retry-safe 15m clamp, and deterministic root-scoped outcomeForTask', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  initializeStandingTaint(store.db);
  let clock = Date.parse('2026-12-15T10:00:00Z');
  const workItems = new WorkItems(store, {
    scopeOf: () => ({ botId: 'pa', account: 'owner' }),
    assertCurrent: () => {},
    now: () => clock,
  });

  const targetWake = clock + 60_000;
  const first = workItems.open(
    'desk-1',
    'owner',
    { title: 'Check portal', doneWhen: 'Checked', nextActionAt: targetWake },
    { taskId: 'task-retry-1', unattended: true },
  );
  assert.equal(first.item.nextActionAt, clock + MIN_UNATTENDED_WAKE_MS);

  clock += 5;
  const retry = workItems.open(
    'desk-1',
    'owner',
    { title: 'Check portal', doneWhen: 'Checked', nextActionAt: targetWake },
    { taskId: 'task-retry-1', unattended: true },
  );
  assert.equal(retry.item.id, first.item.id, 'exact retry returns receipt despite clock advancing');

  setStandingTaint(store.db, 'work', first.item.id, true, clock);
  store.db
    .prepare(
      'INSERT INTO work_item_execution_runs(runId, workItemId, generation, botId) VALUES (?,?,?,?)',
    )
    .run('run-wake-1', first.item.id, 1, 'pa');
  assert.equal(beatStandingTextTainted(store.db, 'pa', [], 'run-wake-1'), true);

  store.db.exec(`CREATE TABLE IF NOT EXISTS wake_runs (
    id TEXT PRIMARY KEY, workItemId TEXT NOT NULL, botId TEXT NOT NULL, account TEXT NOT NULL,
    dueAt INTEGER NOT NULL, trigger TEXT NOT NULL DEFAULT 'due', status TEXT NOT NULL, created INTEGER NOT NULL
  );`);
  for (let i = 0; i < MAX_WORK_WAKES_PER_HOUR; i++) {
    store.db
      .prepare(
        `INSERT INTO wake_runs (id, workItemId, botId, account, dueAt, trigger, status, created)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        `fail-${i}`,
        `w-${i}`,
        'pa',
        'owner',
        clock - 10_000 + i,
        'due',
        'failed',
        clock - 10_000 + i,
      );
  }
  const guard = deferWorkWakeIfBlocked({ db: store.db, botId: 'pa', account: 'owner', now: clock });
  assert.equal(guard.blocked, true);

  const hbDb = memoryDb();
  const hbStore = new HeartbeatStore(hbDb, { now: () => clock, timezone: () => 'UTC' });
  hbDb
    .prepare('INSERT INTO runs(id, chatId, rootRunId) VALUES (?,?,?)')
    .run('s1', 'task-x', 'root-1');
  hbDb
    .prepare('INSERT INTO runs(id, chatId, rootRunId) VALUES (?,?,?)')
    .run('s2', 'task-x', 'root-1');
  hbDb
    .prepare('INSERT INTO runs(id, chatId, rootRunId) VALUES (?,?,?)')
    .run('s3', 'task-x', 'root-1');
  hbStore.saveOutcome({
    runId: 's1',
    verdict: 'notify',
    summary: 'Earlier notify',
    dedupeKey: null,
    cooldownMinutes: null,
    nextIntervalMinutes: null,
    nextBeatAt: null,
    reason: null,
  });
  hbStore.saveOutcome({
    runId: 's2',
    verdict: 'no_change',
    summary: null,
    dedupeKey: null,
    cooldownMinutes: null,
    nextIntervalMinutes: null,
    nextBeatAt: null,
    reason: null,
  });
  assert.equal(outcomeForTask(hbDb, 'task-x', 's3')?.verdict, 'no_change');
});

test('re-review fixes: watch taint, taint migration backfill, manual-plan & spend-cap safe queued delivery, clearRows, dailyRole migration/undo, and timer-preserving updates', async (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  initializeStandingTaint(store.db);
  let clock = Date.parse('2026-12-15T10:00:00Z');
  const workItems = new WorkItems(store, {
    scopeOf: () => ({ botId: 'pa', account: 'owner' }),
    assertCurrent: () => {},
    now: () => clock,
  });
  const watches = new WorkWatches(store, {
    work: workItems,
    probe: async () => ({
      url: '',
      status: 304,
      notModified: true,
      bodyHash: null,
      bytes: 0,
      etag: null,
      lastModified: null,
    }),
  });

  const item = workItems.open(
    'desk-1',
    'owner',
    { title: 'Short timer', doneWhen: 'Done', nextActionAt: clock + 60_000 },
    { unattended: false },
  ).item;
  const edited = workItems.update(
    'desk-1',
    'owner',
    { id: item.id, expectedRevision: item.revision, title: 'Renamed title' },
    { unattended: true },
  ).item;
  assert.equal(edited.nextActionAt, clock + 60_000, 'title edit keeps existing timer');

  setStandingTaint(store.db, 'work', item.id, true, clock);
  store.db
    .prepare(
      `INSERT INTO work_watches (id, workItemId, botId, account, url, everyMinutes, nextCheck, revision, created, updated)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .run('w-1', item.id, 'pa', 'owner', 'https://example.test', 60, clock + 60_000, 1, 1, 1);
  const shownWatches = watches.contextWithIds('desk-1', 'owner');
  assert.deepEqual(shownWatches.shownIds, [item.id]);
  assert.equal(beatStandingTextTainted(store.db, 'pa', shownWatches.shownIds), true);
  const tinyWatches = new WorkWatches(store, {
    work: workItems,
    probe: async () => ({
      url: '',
      status: 304,
      notModified: true,
      bodyHash: null,
      bytes: 0,
      etag: null,
      lastModified: null,
    }),
    limits: { promptChars: 10 as 4000 },
  });
  const omittedWatches = tinyWatches.contextWithIds('desk-1', 'owner');
  assert.deepEqual(omittedWatches.shownIds, []);
  assert.equal(
    beatStandingTextTainted(store.db, 'pa', omittedWatches.shownIds),
    false,
    'oversized omitted watch list does not taint unrelated beats',
  );

  const legacy = memoryDb();
  legacy.exec(`
    CREATE TABLE bot_heartbeats (
      botId TEXT PRIMARY KEY, account TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'dormant',
      intervalMinutes INTEGER NOT NULL DEFAULT 60, nextBeatAt INTEGER, morningTime TEXT,
      quietWindowsJson TEXT NOT NULL DEFAULT '[]', ownerQuietWindowsJson TEXT NOT NULL DEFAULT '[]',
      stateBeforePause TEXT, reason TEXT, agenda TEXT NOT NULL DEFAULT '', agendaRevision INTEGER NOT NULL DEFAULT 1,
      orientationDone INTEGER NOT NULL DEFAULT 0, consecutiveSilent INTEGER NOT NULL DEFAULT 0,
      consecutiveFailures INTEGER NOT NULL DEFAULT 0, quotaHoldUntil INTEGER, pausedByOwner INTEGER NOT NULL DEFAULT 0,
      lastBeatAt INTEGER, lastOutcome TEXT, lastSummary TEXT, lastSummaryTainted INTEGER NOT NULL DEFAULT 0,
      lastFingerprint TEXT, siblingChangeId INTEGER, updated INTEGER NOT NULL
    );
    CREATE TABLE heartbeat_runs (
      id TEXT PRIMARY KEY, botId TEXT NOT NULL, account TEXT NOT NULL, dueAt INTEGER NOT NULL,
      trigger TEXT NOT NULL, deskChatId TEXT, taskChatId TEXT, runId TEXT, status TEXT NOT NULL,
      verdict TEXT, summary TEXT, error TEXT, failureSignature TEXT, created INTEGER NOT NULL, finished INTEGER
    );
    CREATE TABLE heartbeat_dedupe (
      botId TEXT NOT NULL, dedupeKey TEXT NOT NULL, cooldownUntil INTEGER NOT NULL, lastSentAt INTEGER NOT NULL,
      PRIMARY KEY(botId, dedupeKey)
    );
    CREATE TABLE heartbeat_outcomes (
      runId TEXT PRIMARY KEY, verdict TEXT NOT NULL, summary TEXT, dedupeKey TEXT, cooldownMinutes INTEGER,
      nextIntervalMinutes INTEGER, nextBeatAt INTEGER, reason TEXT, created INTEGER NOT NULL
    );
  `);
  const recentAt = clock - 60_000;
  legacy
    .prepare(
      `INSERT INTO bot_heartbeats (botId, account, state, stateBeforePause, orientationDone, pausedByOwner, lastSummary, lastSummaryTainted, updated)
       VALUES ('pa', 'owner', 'paused', 'active', 1, 1, 'Tainted old alert', 1, ?)`,
    )
    .run(recentAt);
  legacy
    .prepare(
      `INSERT INTO heartbeat_runs (id, botId, account, dueAt, trigger, runId, status, verdict, summary, created, finished)
       VALUES ('hr-1', 'pa', 'owner', ?, 'morning', 'run-old', 'delivered', 'notify', 'Tainted old alert', ?, ?)`,
    )
    .run(recentAt, recentAt, recentAt);
  legacy
    .prepare(
      `INSERT INTO heartbeat_outcomes (runId, verdict, summary, dedupeKey, created)
       VALUES ('run-old', 'notify', 'Tainted old alert', 'old-key', ?)`,
    )
    .run(recentAt);
  legacy
    .prepare(
      `INSERT INTO heartbeat_dedupe (botId, dedupeKey, cooldownUntil, lastSentAt)
       VALUES ('pa', 'old-key', ?, ?)`,
    )
    .run(clock + 86_400_000, recentAt);

  const migrated = new HeartbeatStore(legacy, { now: () => clock, timezone: () => 'UTC' });
  assert.equal(
    migrated.row('pa')!.dailyRole,
    1,
    'paused active bot keeps dailyRole across migration',
  );
  assert.equal(recentDeliveredSummaries(legacy, 'pa', clock, 5).length, 0);
  assert.deepEqual(activeDedupeKeys(legacy, 'pa', clock), []);

  let qClock = Date.parse('2026-12-14T21:59:00Z');
  const qStore = new HeartbeatStore(store.db, { now: () => qClock, timezone: () => 'UTC' });
  const bot = store.createBot({
    name: 'PA',
    instructions: 'PA',
    provider: 'openai',
    model: 'gpt-5',
  });
  const chat = store.addChat('desk-q', bot.id, 'Desk');
  qStore.setQuietHours('owner', [{ kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' }]);
  qStore.configure(bot.id, 'owner', { morningTime: '08:00', agenda: 'Plan' });
  store.db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(qClock, bot.id);

  let spendCapActive = false;
  let manualError: string | null = null;
  const delivered: string[] = [];
  let modelCalls = 0;
  const qRunner = createHeartbeatRunner(
    depsOf(qStore, () => qClock, {
      spendBlocked: () => spendCapActive,
      runHeartbeat: async () => {
        modelCalls++;
        if (manualError) throw new Error(manualError);
        if (modelCalls === 1) {
          qClock = Date.parse('2026-12-14T22:02:00Z');
          qStore.saveOutcome({
            runId: 'q-1',
            verdict: 'notify',
            summary: 'Queued overnight alert.',
            dedupeKey: null,
            cooldownMinutes: null,
            nextIntervalMinutes: null,
            nextBeatAt: null,
            reason: null,
          });
          return { deskChatId: chat.id, taskChatId: 't-q-1', runId: 'q-1', text: '' };
        }
        return { deskChatId: chat.id, taskChatId: 't-q-2', runId: 'q-2', text: '' };
      },
      deliver: async (_id, _who, content) => {
        delivered.push(content);
      },
    }),
  );

  await qRunner.tick();
  assert.equal(delivered.length, 0);
  qClock = Date.parse('2026-12-14T23:00:00Z');
  await qRunner.runNow(bot.id, 'owner');
  assert.ok(qStore.row(bot.id)!.pendingDeliveryJson, 'manual run preserves queued alert');
  qClock = Date.parse('2026-12-15T06:54:00Z');
  manualError = 'transient socket error';
  await qRunner.runNow(bot.id, 'owner');
  assert.equal(
    qStore.get(bot.id)!.nextBeatAt,
    Date.parse('2026-12-15T07:00:00Z'),
    'failed manual run preserves 07:00 queued delivery',
  );
  manualError = '429 rate limit exceeded, retry after 3600s';
  qClock = Date.parse('2026-12-15T06:55:00Z');
  await qRunner.runNow(bot.id, 'owner');
  assert.equal(
    qStore.get(bot.id)!.nextBeatAt,
    Date.parse('2026-12-15T07:00:00Z'),
    'quota-held manual run preserves 07:00 queued delivery',
  );
  manualError = null;
  spendCapActive = true;
  qClock = Date.parse('2026-12-15T06:56:00Z');
  await qRunner.runNow(bot.id, 'owner');
  assert.equal(
    qStore.get(bot.id)!.nextBeatAt,
    Date.parse('2026-12-15T07:00:00Z'),
    'rejected manual run under spend cap does not push back queued delivery',
  );

  qClock = Date.parse('2026-12-15T07:00:00Z');
  await qRunner.tick();
  assert.deepEqual(
    delivered,
    ['Queued overnight alert.'],
    'spend cap and quota hold do not block zero-token flush',
  );
  spendCapActive = false;
  store.db.prepare('UPDATE bot_heartbeats SET quotaHoldUntil=NULL WHERE botId=?').run(bot.id);
  assert.equal(
    hasDuplicateDelivery(
      store.db,
      bot.id,
      'Queued overnight alert.',
      Date.parse('2026-12-15T23:00:00Z'),
    ),
    true,
    '24h duplicate suppression counts from actual 07:00 delivery time',
  );

  qStore.setQuietHours('owner', [{ kind: 'daily', start: '22:00', end: '09:00', label: 'Sleep' }]);
  store.db
    .prepare(
      'UPDATE bot_heartbeats SET pendingDeliveryJson=?, lastPlanDay=?, lastBeatAt=?, nextBeatAt=? WHERE botId=?',
    )
    .run(
      JSON.stringify({
        heartbeatRunId: 'late-1',
        title: 'Alert',
        summary: 'Late overnight alert',
        verdict: 'notify',
        dedupeKey: null,
        cooldownMinutes: null,
        tainted: false,
        deskChatId: chat.id,
        taskChatId: 't-late',
        runId: 'r-late',
        queuedAt: Date.parse('2026-12-15T22:05:00Z'),
      }),
      '2026-12-15',
      Date.parse('2026-12-15T22:05:00Z'),
      Date.parse('2026-12-16T09:00:00Z'),
      bot.id,
    );
  qClock = Date.parse('2026-12-16T08:30:00Z');
  await qRunner.runNow(bot.id, 'owner');
  qClock = Date.parse('2026-12-16T09:00:00Z');
  await qRunner.tick();
  assert.equal(
    qStore.get(bot.id)!.nextBeatAt,
    Date.parse('2026-12-16T09:01:00Z'),
    'manual run at 08:30 plus 09:00 alert flush still schedules today missed 08:00 plan promptly',
  );

  const bot2 = store.createBot({
    name: 'Second',
    instructions: 'Second',
    provider: 'openai',
    model: 'gpt-5',
  });
  qStore.configure(bot2.id, 'owner', { morningTime: '08:00', agenda: 'Plan 2' });
  let bot2Ran = 0;
  let failFlush = true;
  const multiRunner = createHeartbeatRunner(
    depsOf(qStore, () => qClock, {
      runHeartbeat: async (who) => {
        if (who.botId === bot2.id) bot2Ran++;
        return {
          deskChatId: chat.id,
          taskChatId: `tm-${bot2Ran}`,
          runId: `rm-${bot2Ran}`,
          text: '',
        };
      },
      deliver: async () => {
        if (failFlush) throw new Error('delivery failed');
      },
    }),
  );
  qClock = Date.parse('2026-12-17T09:30:00Z');
  store.db
    .prepare('UPDATE bot_heartbeats SET pendingDeliveryJson=?, nextBeatAt=? WHERE botId=?')
    .run(
      JSON.stringify({
        heartbeatRunId: 'fail-1',
        title: 'Fail',
        summary: 'Retryable alert',
        verdict: 'notify',
        dedupeKey: null,
        cooldownMinutes: null,
        tainted: false,
        deskChatId: chat.id,
        taskChatId: 'tf',
        runId: 'rf',
        queuedAt: qClock - 60_000,
      }),
      qClock - 1000,
      bot.id,
    );
  store.db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(qClock, bot2.id);
  await multiRunner.tick();
  assert.equal(bot2Ran, 1, 'failed queued delivery on bot 1 never starves bot 2');
  assert.ok(qStore.row(bot.id)!.pendingDeliveryJson, 'failed delivery stays queued for retry');
  assert.equal(qStore.get(bot.id)!.nextBeatAt, qClock + 5 * 60_000);
  failFlush = false;

  store.db
    .prepare('UPDATE bot_heartbeats SET pendingDeliveryJson=? WHERE botId=?')
    .run(JSON.stringify({ heartbeatRunId: 'x', summary: 'Stale' }), bot.id);
  clearRows(store.db, { rootId: chat.id });
  assert.equal(qStore.row(bot.id)!.pendingDeliveryJson, null, 'clearRows clears queued alert');

  const tempBot = store.createBot({
    name: 'Temp',
    instructions: 'Specialist',
    provider: 'openai',
    model: 'gpt-5',
  });
  qStore.ensure(tempBot.id, 'owner');
  qStore.scheduleAfterDream(tempBot.id, 'owner', true);
  assert.equal(qStore.row(tempBot.id)!.dailyRole, 0);
  const rhythm = siblingRhythm(store, qStore);
  rhythm.change(tempBot.id, 'owner', { morningTime: '09:00' });
  const rev = qStore.row(tempBot.id)!.siblingChangeId!;
  const before = JSON.parse(
    (
      store.db.prepare('SELECT beforeValue FROM preference_audit WHERE id=?').get(rev) as {
        beforeValue: string;
      }
    ).beforeValue,
  );
  rhythm.undo(`heartbeat:${tempBot.id}`, before, rev);
  assert.equal(qStore.row(tempBot.id)!.dailyRole, 0, 'Undo keeps temporary bot non-permanent');

  store.db
    .prepare('UPDATE bot_heartbeats SET pendingDeliveryJson=?, nextBeatAt=? WHERE botId=?')
    .run(
      JSON.stringify({
        heartbeatRunId: 'temp-q-1',
        title: 'Temp alert',
        summary: 'Temp bot queued alert',
        verdict: 'notify',
        dedupeKey: null,
        cooldownMinutes: null,
        tainted: false,
        deskChatId: chat.id,
        taskChatId: 'tt-1',
        runId: 'rt-1',
        queuedAt: qClock,
      }),
      qClock + 3_600_000,
      tempBot.id,
    );
  qClock += 60_000;
  await qRunner.runNow(tempBot.id, 'owner');
  assert.equal(
    qStore.get(tempBot.id)!.state,
    'active',
    'manual run on temporary bot with closed work stays active while alert is queued',
  );
  assert.ok(qStore.row(tempBot.id)!.pendingDeliveryJson);
});
