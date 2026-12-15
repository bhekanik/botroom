import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { HeartbeatStore } from '../../server/work/heartbeat/heartbeat-store.ts';
import { heartbeatTools } from '../../server/work/heartbeat/heartbeat-tools.ts';
import { Type } from '@earendil-works/pi-ai';
import { WorkItems } from '../../server/work/work-items.ts';
import { initializeWorkItems } from '../../server/work/work-item-schema.ts';
import {
  beatStartsTainted,
  beatStandingTextTainted,
  standingTaintMarked,
} from '../../server/trust/standing-taint.ts';
import type { TestContext } from 'node:test';

function heartbeatFixture(t: TestContext) {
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
  initializeWorkItems(db);
  const store = new HeartbeatStore(db, { now: () => 1_000, timezone: () => 'UTC' });
  t.after(() => db.close());
  return { db, store };
}

function workFixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const work = new WorkItems(
    { db },
    {
      scopeOf: (chatId, account) =>
        account === 'owner' && chatId === 'chat1' ? { botId: 'bot', account } : null,
      assertCurrent: () => {},
      now: () => 1_000,
    },
  );
  const meta = (extra: Record<string, unknown> = {}) => ({
    taskId: 'task',
    chatId: 'chat1',
    account: 'owner',
    runId: 'run-1',
    stopEpoch: 0,
    ...extra,
  });
  t.after(() => db.close());
  return { db, work, meta };
}

test('each piece of a bot’s standing text keeps its own mark, so a clean reason cannot clear a marked agenda', (t) => {
  const { db, store } = heartbeatFixture(t);
  const bot = { id: 'pa', name: 'PA', instructions: '', provider: 'openai', model: 'gpt-5' };
  const chat = { id: 'desk-1', botId: 'pa', lineage: ['owner', 'pa'] };
  type Handler = (
    args: Record<string, unknown>,
    api: { taskId: string },
    ctx: unknown,
    chat: unknown,
    bot: unknown,
    capture: unknown,
  ) => unknown;
  const setter = (tainted: boolean) => {
    const handlers: Record<string, Handler> = {};
    heartbeatTools({
      tool: (name, _description, _parameters, run) => {
        handlers[name] = run as unknown as Handler;
        return { name } as never;
      },
      Type,
      heartbeats: store,
      accountOf: () => 'owner',
      ownsBot: () => true,
      siblingBotId: () => 'pa',
      changeSibling: () => {
        throw new Error('not a sibling');
      },
      isUnattended: () => false,
      isTainted: () => tainted,
      onChanged: () => {},
    });
    const run = handlers.set_heartbeat!;
    return (args: Record<string, unknown>) =>
      run(args, { taskId: 'task' }, {}, chat, bot, { run: { id: 'run', rootRunId: 'root' } });
  };

  setter(true)({ agenda: 'Watch the page and check it weekly.', reason: 'Outside feed.' });
  assert.equal(beatStandingTextTainted(db, 'pa'), true);

  setter(false)({ reason: null });
  assert.equal(
    beatStandingTextTainted(db, 'pa'),
    true,
    'a clean reason rewrite leaves the marked agenda in force',
  );

  setter(false)({
    quietWindows: [{ kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' }],
  });
  assert.equal(beatStandingTextTainted(db, 'pa'), true);

  setter(false)({ agenda: 'Sweep my own open work each morning.' });
  assert.equal(beatStandingTextTainted(db, 'pa'), false);
});

test('a marked quiet-window label stops counting once the labels are removed', (t) => {
  const { db, store } = heartbeatFixture(t);
  store.configure('pa', 'owner', { intervalMinutes: 60 });
  const chat = { id: 'desk-1', botId: 'pa', lineage: ['owner', 'pa'] };
  const bot = { id: 'pa', name: 'PA', instructions: '', provider: 'openai', model: 'gpt-5' };
  let tainted = true;
  const handlers: Record<string, (...args: never[]) => unknown> = {};
  heartbeatTools({
    tool: (name, _description, _parameters, run) => {
      handlers[name] = run as never;
      return { name } as never;
    },
    Type,
    heartbeats: store,
    accountOf: () => 'owner',
    ownsBot: () => true,
    siblingBotId: () => 'pa',
    changeSibling: () => {
      throw new Error('not a sibling');
    },
    isUnattended: () => false,
    isTainted: () => tainted,
    onChanged: () => {},
  });
  const run = handlers.set_heartbeat!;
  const call = (args: Record<string, unknown>) =>
    run(
      args as never,
      { taskId: 'task' } as never,
      {} as never,
      chat as never,
      bot as never,
      {
        run: { id: 'run', rootRunId: 'root' },
      } as never,
    );

  call({ quietWindows: [{ kind: 'daily', start: '22:00', end: '07:00', label: 'Sleep' }] });
  assert.equal(beatStandingTextTainted(db, 'pa'), true);

  tainted = false;
  call({ quietWindows: [{ kind: 'daily', start: '22:00', end: '07:00' }] });
  assert.equal(beatStandingTextTainted(db, 'pa'), false);
});

test('a work item’s mark follows its text, not every write to the item', (t) => {
  const { db, work, meta } = workFixture(t);
  const { item } = work.open(
    'chat1',
    'owner',
    {
      title: 'Reply to the supplier',
      doneWhen: 'The reply is sent',
      nextAction: 'Draft the reply',
    },
    meta({ tainted: true, taskId: 'open-1' }),
  );
  assert.equal(beatStandingTextTainted(db, 'bot'), true);

  const reprioritised = work.update(
    'chat1',
    'owner',
    { id: item.id, expectedRevision: item.revision, priority: 3 },
    meta({ taskId: 'priority-1' }),
  ).item;
  assert.equal(
    beatStandingTextTainted(db, 'bot'),
    true,
    'a clean run that changes only the priority leaves the outside-derived text marked',
  );

  work.close(
    'chat1',
    'owner',
    { id: item.id, expectedRevision: reprioritised.revision, status: 'done', evidence: 'Sent it' },
    meta({ taskId: 'close-1' }),
  );
  assert.equal(beatStandingTextTainted(db, 'bot'), false, 'a closed item is not in the beat');

  const second = work.open(
    'chat1',
    'owner',
    { title: 'Book the van', doneWhen: 'The van is booked', nextAction: 'Pick a date' },
    meta({ tainted: true, taskId: 'open-2' }),
  ).item;
  assert.equal(beatStandingTextTainted(db, 'bot'), true);

  work.update(
    'chat1',
    'owner',
    { id: second.id, expectedRevision: second.revision, nextAction: 'Book it for Friday' },
    meta({ taskId: 'update-2' }),
  );
  assert.equal(beatStandingTextTainted(db, 'bot'), false, 'a clean rewrite clears the mark');
});

test('a run outcome that writes no text leaves a marked item marked, and one that rewrites text clears it', (t) => {
  const { db, work, meta } = workFixture(t);
  const { item } = work.open(
    'chat1',
    'owner',
    { title: 'Reply to the supplier', doneWhen: 'The reply is sent', nextAction: 'Draft it' },
    meta({ tainted: true, taskId: 'open-1' }),
  );

  work.outcome(
    'chat1',
    'owner',
    { workItemId: item.id, outcome: 'wait', reason: 'Waiting on the date', wakeAt: 2_000 },
    meta({ taskId: 'wait-1' }),
  );
  assert.equal(
    beatStandingTextTainted(db, 'bot'),
    true,
    'an outcome that keeps the old text does not clear the mark',
  );

  work.outcome(
    'chat1',
    'owner',
    {
      workItemId: item.id,
      outcome: 'continue',
      reason: 'Drafted it myself',
      nextAction: 'Send the drafted reply',
    },
    meta({ taskId: 'continue-1' }),
  );
  assert.equal(beatStandingTextTainted(db, 'bot'), false, 'a clean rewrite clears the mark');
});

test('an ask outcome that writes its reason into the next action marks that text', (t) => {
  const { db, work, meta } = workFixture(t);
  const { item } = work.open(
    'chat1',
    'owner',
    {
      title: 'Book the van',
      doneWhen: 'The van is booked',
      nextAction: 'Pick a date',
      waitingOn: 'A date from you',
    },
    meta({ taskId: 'open-1' }),
  );
  assert.equal(beatStandingTextTainted(db, 'bot'), false);

  work.outcome(
    'chat1',
    'owner',
    {
      workItemId: item.id,
      outcome: 'ask',
      waitingOn: 'A date from you',
      reason: 'Which day suits you?',
    },
    meta({ taskId: 'ask-1', tainted: true }),
  );
  assert.equal(
    beatStandingTextTainted(db, 'bot'),
    true,
    'the reason written into the next action carries the run’s mark',
  );
});

test('only a recalled note that was saved after reading outside content taints the beat', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-standing-taint-'));
  const store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Own daily orientation.',
    provider: 'openai',
    model: 'gpt-6-luna',
  });
  const db = store.db;
  initializeWorkItems(db);
  const knowledge = new Knowledge(store, join(directory, 'knowledge'));
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const save = (options: { title: string; tainted?: boolean; id?: string }) =>
    knowledge.save(
      bot.id,
      {
        ...(options.id ? { id: options.id, expectedRevision: 1 } : {}),
        note: { title: options.title, body: 'The demo moved to Thursday.', tags: [] },
      },
      [],
      null,
      undefined,
      undefined,
      { account: 'owner', tainted: options.tainted },
    );

  const fromOutside = save({ title: 'Demo date', tainted: true });
  const clean = save({ title: 'Van hire' });
  assert.equal(standingTaintMarked(db, 'note', fromOutside.id), true);
  assert.equal(standingTaintMarked(db, 'note', clean.id), false);

  assert.equal(beatStartsTainted(db, bot.id, [fromOutside.id]), true);
  assert.equal(beatStartsTainted(db, bot.id, [clean.id]), false);
  assert.equal(beatStartsTainted(db, bot.id, []), false);

  save({ id: fromOutside.id, title: 'Demo date', tainted: false });
  assert.equal(beatStartsTainted(db, bot.id, [fromOutside.id]), false);
});
