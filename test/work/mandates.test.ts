import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Mandates } from '../../server/work/mandates.ts';
import { createGoalRuns } from '../../server/work/goal-runs.ts';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import type { TestContext } from 'node:test';
import type { WorkItem } from '../../server/work/work-items.ts';

const DAY = 86_400_000;

function goals(t: TestContext, at = { now: 1_000_000 }) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    'CREATE TABLE runs (id TEXT PRIMARY KEY, chatId TEXT, requestId TEXT, rootRunId TEXT); CREATE TABLE work_items (id TEXT PRIMARY KEY, status TEXT, title TEXT, nextActionAt INTEGER)',
  );
  const ended: string[] = [],
    told: string[] = [];
  let submitted = 0;
  const mandates = new Mandates(db, { now: () => at.now, endTask: (root) => ended.push(root) });
  const runs = createGoalRuns({
    db,
    mandates,
    now: () => at.now,
    zone: () => 'UTC',
    botName: () => 'PA',
    log: () => {},
    cardLines: () => [],
    workItems: {
      outcomeFor: () => null,
      stop: () => {},
      present: (row) => row as unknown as WorkItem,
    },
    submit: async () => {
      submitted++;
      return { wait: async () => {} };
    },
    tell: (_chat, _key, text) => told.push(text),
  });
  const open = (id: string, endsInDays = 7) => {
    db.prepare("INSERT OR REPLACE INTO work_items VALUES (?, 'open', 'Boiler quotes', NULL)").run(
      id,
    );
    return mandates.create({
      workItemId: id,
      rootRunId: `root-${id}`,
      chatId: 'chat',
      botId: 'bot',
      account: 'owner',
      cardId: 'card',
      spendLimitMicros: 5_000_000,
      endsAt: at.now + endsInDays * DAY,
    });
  };
  const item = (id: string) =>
    ({ id, title: 'Boiler quotes', status: 'open', nextActionAt: at.now }) as unknown as WorkItem;
  return { db, at, mandates, runs, open, item, ended, told, submitted: () => submitted };
}

test('a goal past its end date stops on its own, says so once, and retires what it allowed', async (t) => {
  const g = goals(t);
  g.open('a');
  g.at.now += 7 * DAY;
  const held = await g.runs.run(g.item('a'));
  assert.equal(held!.hold, true);
  assert.equal(g.submitted(), 0, 'no step runs after the end');
  assert.equal(g.mandates.view('a')!.state, 'ended');
  assert.equal(g.mandates.view('a')!.endReason, 'expired');
  assert.deepEqual(g.ended, ['root-a']);
  assert.deepEqual(g.told, [
    'PA stopped working on “Boiler quotes” on its own because the end date you set passed. It will carry on when you ask.',
  ]);
  assert.equal(
    await g.runs.run(g.item('a')),
    null,
    'an ended goal leaves the item to an ordinary wake',
  );
});

test('the sweep ends a goal whose item closed or whose end passed, and leaves a running goal alone', (t) => {
  const g = goals(t);
  g.open('closed');
  g.open('late', 7);
  g.open('running', 30);
  g.db.prepare("UPDATE work_items SET status='done' WHERE id='closed'").run();
  g.at.now += 8 * DAY;
  g.runs.sweep();
  assert.equal(g.mandates.view('closed')!.endReason, 'done');
  assert.equal(g.mandates.view('late')!.endReason, 'expired');
  assert.equal(g.mandates.view('running')!.state, 'working');
  assert.equal(g.told.length, 1, 'only the expired goal says so; a finished one already reported');
  g.runs.sweep();
  assert.equal(g.told.length, 1);
});

test('a goal card may list nothing, and only a goal card takes an end and a limit', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const policy = new Policy(store);
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Help',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Task');
  policy.given.noteOwner('root-1', 'Keep checking the council page until the permit is granted.');
  const approved: unknown[] = [];
  policy.applyGoal = (goal) => approved.push(goal);
  const proposed = policy.proposeTaskCard({
    chatId: 'chat',
    botId: bot.id,
    account: 'owner',
    principals: [bot.id],
    rootRunId: 'root-1',
    intent: 'Keep checking',
    lines: [],
    deadline: Date.now() + 60_000,
    goal: { workItemId: 'item-1', title: 'Permit', doneWhen: 'The permit is granted' },
  });
  assert.equal(proposed.status, 'needs_owner_approval');
  assert.deepEqual(proposed.card!.payload.lines, []);
  const task = policy.proposeTaskCard({
    chatId: 'chat',
    botId: bot.id,
    account: 'owner',
    principals: [bot.id],
    rootRunId: 'root-2',
    intent: 'Mail Sam',
    lines: [{ action: 'send', recipients: ['sam@example.com'] }],
    deadline: Date.now() + 60_000,
  });
  assert.throws(
    () =>
      policy.decideCard(
        {
          id: task.card!.id,
          fingerprint: task.card!.fingerprint,
          decision: 'allow',
          goal: { endsInDays: 7, spendLimitMicros: 5_000_000 },
        },
        'owner',
      ),
    /Only Go ahead on a goal plan/,
  );
  assert.throws(
    () =>
      policy.decideCard(
        {
          id: proposed.card!.id,
          fingerprint: proposed.card!.fingerprint,
          decision: 'allow',
          goal: { endsInDays: 7, spendLimitMicros: 7_000_000 },
        },
        'owner',
      ),
    /spend limit the card offers/,
  );
  assert.equal(
    policy.card(proposed.card!.id)!.status,
    'pending',
    'a refused choice approves nothing',
  );
  policy.decideCard(
    { id: proposed.card!.id, fingerprint: proposed.card!.fingerprint, decision: 'allow' },
    'owner',
  );
  assert.equal(approved.length, 1, 'the defaults apply when the person changes nothing');
  assert.equal(policy.card(proposed.card!.id)!.payload.goal!.endsInDays, 7);
});

test('raising an expired goal is refused without changing its limit, and replacing a live goal retires its previous root', (t) => {
  const g = goals(t);
  g.open('expired-goal', 7);
  g.at.now += 7 * DAY;
  assert.throws(() => g.mandates.raise('expired-goal', 'owner'), /not running/);
  assert.equal(
    g.mandates.get('expired-goal')!.spendLimitMicros,
    5_000_000,
    'an expired goal keeps its limit',
  );

  g.open('replaced-goal', 7);
  g.mandates.create({
    workItemId: 'replaced-goal',
    rootRunId: 'root-new',
    chatId: 'chat',
    botId: 'bot',
    account: 'owner',
    cardId: 'card-2',
    spendLimitMicros: 5_000_000,
    endsAt: g.at.now + 7 * DAY,
  });
  assert.deepEqual(
    g.ended,
    ['root-replaced-goal'],
    'replacing a live mandate retires the old root when no other live mandate uses it',
  );
});
