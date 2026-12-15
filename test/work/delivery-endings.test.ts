import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { writeDeliveryReceipt } from '../../server/work/delivery-receipts.ts';
import { endingSentence, endingStep } from '../../contracts/display/delivery-ending.ts';
import type { TestContext } from 'node:test';

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'delivery-endings-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const seeded = runtime.store.beginRun(desk.id, 'seed', null)!;
  const item = runtime.workItems.open(
    desk.id,
    'owner',
    {
      title: 'Watch the council',
      doneWhen: 'BK knows the date',
      nextAction: 'Read the page',
      authority: 'read',
    },
    { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
  ).item;
  runtime.store.finishRun(seeded.id, 'completed');
  const db = runtime.store.db;
  let clock = 1_000;
  const wake = (
    id: string,
    ending: { result?: string; failure?: string },
    runId: string | null = null,
  ) => {
    clock += 1_000;
    db.prepare(
      'INSERT INTO wake_runs (id, workItemId, botId, account, dueAt, deskChatId, runId, status, created) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(id, item.id, bot.id, 'owner', clock, desk.id, runId, 'delivered', clock);
    writeDeliveryReceipt(db, {
      source: 'wake',
      sourceId: id,
      chatId: desk.id,
      ...ending,
      now: clock,
    });
  };
  const quietWake = (id: string) => {
    clock += 1_000;
    db.prepare(
      'INSERT INTO wake_runs (id, workItemId, botId, account, dueAt, deskChatId, status, created) VALUES (?,?,?,?,?,?,?,?)',
    ).run(id, item.id, bot.id, 'owner', clock, desk.id, 'recorded', clock);
  };
  const job = (id: string, status: string, reasonCode: string | null) => {
    clock += 1_000;
    db.prepare(
      "INSERT INTO execution_jobs (id, requestKey, botId, chatId, input, requirements, status, reason, deadline, created, updated, workItem, reasonCode) VALUES (?,?,?,?,'{}','[]',?,'x',?,?,?,?,?)",
    ).run(id, id, bot.id, desk.id, status, clock + 1, clock, clock, item.id, reasonCode);
  };
  const ending = async () => {
    const [shown] = runtime.workEndings.attach((await runtime.snapshot(desk.id, 'owner')).work) as {
      ending: { source: string; reasonCode: string | null; provider: string | null } | null;
    }[];
    return shown!.ending;
  };
  return { runtime, desk, bot, item, db, wake, quietWake, job, ending };
}

test('a failed wake shows its reason on the work row until a later run ends well', async (t) => {
  const h = await workspace(t);
  assert.equal(await h.ending(), null);
  h.db
    .prepare("INSERT INTO run_failures (runId, kind, provider) VALUES ('run-q','quota','openai')")
    .run();
  h.wake('wake-1', { failure: 'quota' }, 'run-q');
  const failed = await h.ending();
  assert.equal(failed?.source, 'wake');
  assert.equal(failed?.reasonCode, 'quota');
  assert.equal(failed?.provider, 'openai');
  assert.equal(
    endingSentence({ outcome: 'not_accepted', failure: null, ...failed! }),
    'openai usage limit reached',
  );
  assert.ok(endingStep({ outcome: 'not_accepted', failure: null, ...failed! }));
  h.quietWake('wake-2');
  assert.equal(await h.ending(), null, 'a later quiet check clears the old failure');
});

test('a failed job on the item shows its reason, and a later completed job clears it', async (t) => {
  const h = await workspace(t);
  h.job('job-1', 'failed', 'worker_offline');
  assert.equal((await h.ending())?.reasonCode, 'worker_offline');
  h.job('job-2', 'completed', null);
  assert.equal(await h.ending(), null);
});

test('a person’s Stop and a job with no registry code are not shown as failures', async (t) => {
  const h = await workspace(t);
  h.wake('wake-1', { failure: 'stopped' });
  assert.equal(await h.ending(), null, 'a Stop');
  h.job('job-1', 'failed', 'not_in_the_list');
  assert.equal(await h.ending(), null, 'an unknown code');
});

test('a wake cut off by a restart reads as unconfirmed, with its own sentence and step', async (t) => {
  const h = await workspace(t);
  h.wake('wake-1', { failure: 'interrupted' });
  const unknown = (await h.ending())!;
  assert.equal(unknown.reasonCode, 'outcome_unknown');
  const ending = {
    outcome: 'unknown' as const,
    failure: null,
    provider: null,
    reasonCode: unknown.reasonCode,
  };
  assert.match(endingSentence(ending), /couldn’t confirm the result arrived/);
  assert.match(endingStep(ending)!.text, /Check the conversation/);
});

test('the bot’s delivery history lists every outcome newest first with the item or schedule it was for', async (t) => {
  const h = await workspace(t);
  h.wake('wake-1', { result: 'delivered' });
  h.wake('wake-2', { failure: 'desk_deleted' });
  const lines = (await h.runtime.snapshot(h.desk.id, 'owner')).deliveries as {
    outcome: string;
    subject: string | null;
    botId: string;
    reasonCode: string | null;
    failure: string | null;
  }[];
  assert.deepEqual(
    lines.map((line) => [line.outcome, line.subject, line.botId, line.reasonCode, line.failure]),
    [
      ['not_accepted', 'Watch the council', h.bot.id, null, 'desk_deleted'],
      ['accepted', 'Watch the council', h.bot.id, null, null],
    ],
  );
  assert.equal(
    endingSentence({
      outcome: 'not_accepted',
      reasonCode: null,
      failure: 'desk_deleted',
      provider: null,
    }),
    'The conversation it was for no longer exists',
  );
});

test('a schedule row names the rule that suppresses it, and only to the person who wrote the rule', async (t) => {
  const h = await workspace(t);
  const schedule = h.runtime.automation.create(
    {
      chatId: h.desk.id,
      prompt: 'Send the Friday brief.',
      spec: { type: 'daily', time: '09:00', timezone: 'Europe/London' },
    },
    { reviewed: true, account: 'owner' },
  );
  assert.deepEqual(h.runtime.automation.outcome(schedule.id, 'owner'), {
    ending: null,
    suppressedBy: null,
  });
  h.db
    .prepare(
      "INSERT INTO constraints(id,botId,account,text,kind,source,status,revision,created,updated,targetKind,targetId) VALUES ('c1',?,'owner','Do not send the Friday brief','do_not','user','active',1,1,1,'schedule',?)",
    )
    .run(h.bot.id, schedule.id);
  assert.deepEqual(h.runtime.automation.outcome(schedule.id, 'owner').suppressedBy, {
    text: 'Do not send the Friday brief',
  });
  assert.deepEqual(h.runtime.automation.outcome(schedule.id, 'someone-else').suppressedBy, {
    text: null,
  });
});
