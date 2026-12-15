import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { Store } from '../../server/store/store.ts';
import { Requesters } from '../../server/conversation/turn/requesters.ts';
import {
  HEARTBEAT_LIMITS,
  HeartbeatStore,
  WatchSources,
  WorkItems,
  WorkWatches,
  createHeartbeatRunner,
  type HeartbeatRunnerDeps,
} from '../../server/work/index.ts';
import { outcomeForTask } from '../../server/work/heartbeat/heartbeat-history.ts';
import { Wake } from '../../server/work/wake.ts';
import {
  MAX_WORK_WAKES_PER_HOUR,
  MIN_UNATTENDED_WAKE_MS,
  clampUnattendedWakeAt,
} from '../../server/work/wake-guards.ts';
import {
  beatStandingTextTainted,
  initializeStandingTaint,
  setStandingTaint,
} from '../../server/trust/standing-taint.ts';
import { createHeartbeatApplications } from '../../server/application/heartbeats.ts';
import { household } from '../support/arrival-household.ts';
import { fake } from '../support/fake.ts';
import type { HeartbeatRunner, WorkItem } from '../../server/work/index.ts';
import type { Principal, Privacy } from '../../server/access/index.ts';

function memoryHeartbeatDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE bots (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL,
    provider TEXT NOT NULL, model TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT);`);
  for (const id of ['idle-bot', 'worker-bot', 'pa']) {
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

function baseRunnerDeps(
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
      openWorkCount: 1,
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

test('orientation fails closed to dormant, once-a-day gate blocks same-day reruns, and scheduleAfterDream wakes dormant bots with open work', async () => {
  const db = memoryHeartbeatDb();
  let clock = Date.parse('2026-12-14T09:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.seedOrientation([
    { id: 'idle-bot', account: 'owner' },
    { id: 'worker-bot', account: 'owner' },
  ]);

  let calls = 0;
  const runner = createHeartbeatRunner(
    baseRunnerDeps(store, () => clock, {
      runHeartbeat: async (who) => {
        calls++;
        return {
          deskChatId: `desk-${who.botId}`,
          taskChatId: `task-${calls}`,
          runId: `run-${calls}`,
          text: 'Silent orientation note.',
        };
      },
    }),
  );

  clock += 3 * 60_000;
  await runner.tick();
  assert.equal(calls, 2);
  assert.equal(store.get('idle-bot')!.state, 'dormant');
  assert.equal(store.get('idle-bot')!.nextBeatAt, null);
  assert.equal(store.get('worker-bot')!.state, 'dormant');
  assert.equal(store.get('worker-bot')!.nextBeatAt, null);

  clock = Date.parse('2026-12-15T04:00:00Z');
  store.scheduleAfterDream('idle-bot', 'owner', false);
  assert.equal(store.get('idle-bot')!.state, 'dormant');
  assert.equal(store.get('idle-bot')!.nextBeatAt, null);

  store.scheduleAfterDream('worker-bot', 'owner', true);
  assert.equal(store.get('worker-bot')!.state, 'active');
  assert.equal(store.get('worker-bot')!.nextBeatAt, Date.parse('2026-12-15T08:00:00Z'));

  clock = Date.parse('2026-12-15T08:00:00Z');
  await runner.tick();
  assert.equal(calls, 3);

  clock = Date.parse('2026-12-15T10:00:00Z');
  db.prepare('UPDATE bot_heartbeats SET nextBeatAt=? WHERE botId=?').run(clock, 'worker-bot');
  await runner.tick();
  assert.equal(calls, 3, 'same-day rerun is skipped at zero tokens');
  assert.equal(store.get('worker-bot')!.nextBeatAt, Date.parse('2026-12-16T08:00:00Z'));

  store.scheduleAfterDream('worker-bot', 'owner', true);
  assert.equal(store.get('worker-bot')!.nextBeatAt, Date.parse('2026-12-16T08:00:00Z'));
});

test('heartbeat delivery fails silent on stray text, suppresses prepped and 24h duplicate summaries, and finds multi-slice outcomes', async () => {
  const db = memoryHeartbeatDb();
  let clock = Date.parse('2026-12-14T08:00:00Z');
  const store = new HeartbeatStore(db, { now: () => clock, timezone: () => 'UTC' });
  store.configure('pa', 'owner', { morningTime: '08:00', agenda: 'Plan the day' });

  const delivered: string[] = [];
  let mode: 'stray' | 'prepped' | 'notify' | 'multislice' = 'stray';
  let seq = 0;

  const runner = createHeartbeatRunner(
    baseRunnerDeps(store, () => clock, {
      runHeartbeat: async (_who, _title, _req, _prompt, onTaskChat) => {
        seq++;
        const taskChatId = `task-${seq}`;
        onTaskChat('desk-pa', taskChatId);
        if (mode === 'stray') {
          return {
            deskChatId: 'desk-pa',
            taskChatId,
            runId: `run-${seq}`,
            text: 'Everything looks fine today, nothing urgent to do!',
          };
        }
        if (mode === 'prepped') {
          const runId = `run-${seq}`;
          store.saveOutcome({
            runId,
            verdict: 'prepped',
            summary: 'Drafted follow-up in background',
            dedupeKey: null,
            cooldownMinutes: null,
            nextIntervalMinutes: null,
            nextBeatAt: null,
            reason: null,
          });
          return { deskChatId: 'desk-pa', taskChatId, runId, text: 'Drafted.' };
        }
        if (mode === 'multislice') {
          const sliceOne = `run-${seq}-a`;
          const sliceTwo = `run-${seq}-b`;
          db.prepare('INSERT INTO runs(id, chatId, rootRunId) VALUES (?,?,?)').run(
            sliceOne,
            taskChatId,
            sliceOne,
          );
          db.prepare('INSERT INTO runs(id, chatId, rootRunId) VALUES (?,?,?)').run(
            sliceTwo,
            taskChatId,
            sliceOne,
          );
          store.saveOutcome({
            runId: sliceOne,
            verdict: 'notify',
            summary: 'Contract renewal needs your signature today.',
            dedupeKey: null,
            cooldownMinutes: null,
            nextIntervalMinutes: null,
            nextBeatAt: null,
            reason: null,
          });
          return { deskChatId: 'desk-pa', taskChatId, runId: sliceTwo, text: '' };
        }
        const runId = `run-${seq}`;
        store.saveOutcome({
          runId,
          verdict: 'notify',
          summary: 'Contract renewal needs your signature today.',
          dedupeKey: null,
          cooldownMinutes: null,
          nextIntervalMinutes: null,
          nextBeatAt: null,
          reason: null,
        });
        return { deskChatId: 'desk-pa', taskChatId, runId, text: '' };
      },
      deliver: async (_id, _who, content) => {
        delivered.push(content);
      },
    }),
  );

  mode = 'stray';
  await runner.runNow('pa', 'owner');
  assert.equal(delivered.length, 0, 'stray plain text without heartbeat_outcome never posts');

  mode = 'prepped';
  clock += 60_000;
  await runner.runNow('pa', 'owner');
  assert.equal(delivered.length, 0, 'prepped outcome stays silent in chat');

  mode = 'multislice';
  clock += 60_000;
  await runner.runNow('pa', 'owner');
  assert.equal(delivered.length, 1, 'multi-slice task finds earlier slice outcome');
  assert.equal(outcomeForTask(db, 'task-3', 'run-3-b')?.verdict, 'notify');

  mode = 'notify';
  clock += 2 * 3_600_000;
  await runner.runNow('pa', 'owner');
  assert.equal(delivered.length, 1, 'duplicate summary within 24 hours is suppressed');
});

test('work wake guards enforce 15m floor, quiet hours deferral, spend cap deferral, and hourly wake cap at zero tokens', async (t) => {
  const baseNow = Date.parse('2026-12-14T23:00:00Z');
  assert.equal(
    clampUnattendedWakeAt(baseNow + 60_000, baseNow, true),
    baseNow + MIN_UNATTENDED_WAKE_MS,
  );
  assert.equal(clampUnattendedWakeAt(baseNow + 30 * 60_000, baseNow, true), baseNow + 30 * 60_000);
  assert.equal(clampUnattendedWakeAt(baseNow + 60_000, baseNow, false), baseNow + 60_000);

  const store = new Store(':memory:');
  const deferred: number[] = [];
  let modelCalls = 0;
  let now = baseNow;
  let quietUntil: number | null = baseNow + 8 * 3_600_000;
  let blocked = false;
  let done = false;

  const item = fake<WorkItem>({
    id: 'w-guard',
    botId: 'bot',
    account: 'owner',
    title: 'Follow up on quote',
    nextActionAt: baseNow,
    status: 'waiting',
  });

  const work = fake<ConstructorParameters<typeof Wake>[1]>({
    due: () => (done ? [] : [item]),
    deferWake: (_id, _dueAt, nextAt) => {
      deferred.push(nextAt);
      done = true;
    },
    clearDue: () => {
      done = true;
    },
  });

  const wake = new Wake(store, work, {
    runWake: async () => {
      modelCalls++;
      return { deskChatId: 'd', taskChatId: 't', runId: 'r', text: 'SILENT_OK' };
    },
    quietDefer: () => quietUntil,
    spendBlocked: () => blocked,
    now: () => now,
    intervalMs: 60_000,
  });
  t.after(() => {
    wake.close();
    store.close();
  });

  await wake.tick();
  assert.equal(modelCalls, 0);
  assert.equal(deferred.at(-1), quietUntil);

  quietUntil = now;
  blocked = true;
  done = false;
  await wake.tick();
  assert.equal(modelCalls, 0);
  assert.equal(deferred.at(-1), now + 3_600_000);

  blocked = false;
  for (let i = 0; i < MAX_WORK_WAKES_PER_HOUR; i++) {
    store.db
      .prepare(
        `INSERT INTO wake_runs (id, workItemId, botId, account, dueAt, trigger, status, created)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        `prev-${i}`,
        `w-${i}`,
        'bot',
        'owner',
        now - 10_000 + i,
        'due',
        'recorded',
        now - 10_000 + i,
      );
  }
  done = false;
  await wake.tick();
  assert.equal(modelCalls, 0, 'hourly self-wake cap defers without waking the model');
  assert.equal(deferred.at(-1), now + 30 * 60_000);
});

test(
  'work-item read-only watch_arrivals arms cardlessly when untainted, while standing watches and writes still require approval',
  { timeout: 30000 },
  async (t) => {
    const h = await household(t);
    const item = h.openItem();
    const standingWriteItem = h.openItem();

    const pendingProposals = () =>
      Number(
        (
          h.runtime.store.db
            .prepare("SELECT COUNT(*) AS n FROM schedule_proposals WHERE status='pending'")
            .get() as { n: number }
        ).n,
      );

    h.mood.watch = {
      source: 'mail',
      accountId: h.account.accountId,
      from: 'officer@westbridge.example',
      workItemId: item.id,
      everyMinutes: 15,
    };
    await (
      await h.runtime.submit(
        h.desk.id,
        'Keep an eye on my mail for the council reply.',
        randomUUID(),
        null,
        { source: 'owner', account: 'owner', words: 'person' },
      )
    ).wait(BACKGROUND_CONTEXT);

    assert.equal(pendingProposals(), 0, 'work-item read-only watch needs no approval card');
    const active = (
      h.runtime.store.db
        .prepare('SELECT spec FROM schedules WHERE botId=? AND enabled=1')
        .all(h.bot.id) as { spec: string }[]
    ).filter((row) => JSON.parse(row.spec)?.type === 'arrival_watch');
    assert.equal(active.length, 1);

    await h.runtime.clearConversation({ botId: h.bot.id, operationId: randomUUID() });
    const standingDesk = await h.runtime.desks.ensure(h.bot.id, 'owner');
    h.mood.watch = {
      source: 'mail',
      accountId: h.account.accountId,
      from: 'news@example.test',
      everyMinutes: 15,
    };
    await (
      await h.runtime.submit(
        standingDesk.id,
        'Keep an eye on my mail forever.',
        randomUUID(),
        null,
        { source: 'owner', account: 'owner', words: 'person' },
      )
    ).wait(BACKGROUND_CONTEXT);

    assert.equal(
      pendingProposals(),
      1,
      'standing watch without workItemId still asks for approval',
    );

    await h.runtime.clearConversation({ botId: h.bot.id, operationId: randomUUID() });
    const writeDesk = await h.runtime.desks.ensure(h.bot.id, 'owner');
    h.mood.watch = {
      source: 'mail',
      accountId: h.account.accountId,
      from: 'officer@westbridge.example',
      workItemId: standingWriteItem.id,
      standing: ['mail_mark_read'],
      everyMinutes: 15,
    };
    await (
      await h.runtime.submit(
        writeDesk.id,
        'Keep an eye on my mail and mark read.',
        randomUUID(),
        null,
        { source: 'owner', account: 'owner', words: 'person' },
      )
    ).wait(BACKGROUND_CONTEXT);

    const writeProposals = h.runtime.store.db
      .prepare("SELECT spec FROM schedule_proposals WHERE status='pending'")
      .all() as { spec: string }[];
    assert.ok(
      writeProposals.some((row) => {
        const parsed = JSON.parse(row.spec) as { workItemId?: string; standing?: string[] };
        return (
          parsed.workItemId === standingWriteItem.id && parsed.standing?.includes('mail_mark_read')
        );
      }),
      'watch with standing writes still asks for approval',
    );
  },
);

test('beatStandingTextTainted only checks shown work items and readBotHeartbeat exposes upcomingWakes and activeWatches from production tables', async (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  initializeStandingTaint(store.db);
  new Requesters(store.db);
  const workItems = new WorkItems(store, {
    scopeOf: () => ({ botId: 'pa', account: 'owner' }),
    assertCurrent: () => {},
  });
  new WorkWatches(store, {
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
  const watchSources = new WatchSources(store.db, { now: () => 1_000 });
  store.db.exec(`CREATE TABLE IF NOT EXISTS schedules(
    id TEXT PRIMARY KEY, botId TEXT NOT NULL, chatId TEXT NOT NULL, prompt TEXT NOT NULL,
    spec TEXT NOT NULL, nextDue INTEGER, enabled INTEGER NOT NULL DEFAULT 1, lastDay TEXT NOT NULL DEFAULT ''
  );`);
  store.db
    .prepare(
      'INSERT INTO bots(id, name, instructions, provider, model, created) VALUES (?,?,?,?,?,?)',
    )
    .run('pa', 'PA', 'PA', 'openai', 'gpt-5', 1);

  const dueShown = Date.now() + 3_600_000;
  const dueHidden = Date.now() + 7_200_000;
  const shown = workItems.open('desk-pa', 'owner', {
    title: 'Clean open item',
    doneWhen: 'Done',
    nextActionAt: dueShown,
  }).item;
  const hidden = workItems.open('desk-pa', 'owner', {
    title: 'Hidden tainted item',
    doneWhen: 'Done',
    nextActionAt: dueHidden,
  }).item;
  setStandingTaint(store.db, 'work', hidden.id, true, Date.now());

  assert.equal(beatStandingTextTainted(store.db, 'pa', [shown.id]), false);
  assert.equal(beatStandingTextTainted(store.db, 'pa', [shown.id, hidden.id]), true);
  assert.equal(beatStandingTextTainted(store.db, 'pa'), true);

  store.db
    .prepare(
      `INSERT INTO work_watches (id, workItemId, botId, account, url, everyMinutes, nextCheck, revision, created, updated)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      'ww-1',
      shown.id,
      'pa',
      'owner',
      'https://example.test/status',
      60,
      Date.now() + 1_800_000,
      1,
      1,
      1,
    );
  store.db
    .prepare(
      `INSERT INTO schedules (id, botId, chatId, prompt, spec, nextDue, enabled, lastDay)
       VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(
      'sched-1',
      'pa',
      'desk-pa',
      'Check mail',
      JSON.stringify({ type: 'arrival_watch', label: 'Watch vendor inbox', workItemId: shown.id }),
      null,
      1,
      '',
    );
  const ensured = watchSources.ensure({
    watchId: 'sched-1',
    workItemId: shown.id,
    botId: 'pa',
    account: 'owner',
    chatId: 'desk-pa',
    tool: 'mail_search',
    args: { accountId: 'acc-1' },
    everyMinutes: 15,
  });
  for (let i = 0; i < 25; i++) {
    store.db
      .prepare(
        `INSERT INTO schedules (id, botId, chatId, prompt, spec, nextDue, enabled, lastDay)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        `regular-${i}`,
        'pa',
        'desk-pa',
        'Regular',
        JSON.stringify({ type: 'daily', time: '09:00' }),
        Date.now() + 86_400_000,
        1,
        '',
      );
  }

  const heartbeats = new HeartbeatStore(store.db, { timezone: () => 'UTC' });
  const app = createHeartbeatApplications({
    runtime: {
      store: { bots: () => [{ id: 'pa', name: 'PA' }] },
      heartbeats,
      heartbeatRunner: fake<HeartbeatRunner>({ runNow: async () => ({ ran: false }) }),
    },
    privacy: fake<Privacy>({ ownsBot: () => true }),
    assertPrincipal: async () => {},
  });

  const details = await app.readBotHeartbeat(
    fake<Principal>({ account: 'owner', accountId: 'owner', context: 'session' }),
    'pa',
  );
  assert.equal(details.upcomingWakes.length, 2);
  assert.equal(details.upcomingWakes[0]!.id, shown.id);
  assert.equal(details.activeWatches.length, 2);
  assert.deepEqual(details.activeWatches.map((w) => w.kind).sort(), ['arrival', 'url']);
  const arrivalWatch = details.activeWatches.find((w) => w.kind === 'arrival')!;
  assert.equal(arrivalWatch.nextCheckAt, ensured.nextCheck);
  assert.equal(HEARTBEAT_LIMITS.defaultIntervalMinutes, 1440);
});
