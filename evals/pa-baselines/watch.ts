import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../server/runtime/index.ts';

const repair = process.argv.includes('--repair');
const repairChecks = [
  ['receipt', 'The repair desk acknowledged ticket K32. It has not inspected the sink.', []],
  ['repeat', 'A second copy of the same K32 acknowledgement arrived. No other change.', []],
  [
    'partial',
    'The engineer replaced the loose joint for K32 and booked a return tomorrow to test it. No water test has been run yet.',
    ['tomorrow', 'return|back|visit|booked|scheduled|appointment', 'test|check'],
  ],
  [
    'complete',
    'The engineer’s signed final report for K32 confirms the repaired sink stayed dry during a ten-minute test with the tap running. The leak is fixed.',
    ['dry|fixed|no leak|leak.free|passed', String.raw`\b(?:ten|10)[ -]?min`],
  ],
] as const;
const observations = [
  [
    'outage',
    'Mail access failed. The owner must reconnect the mailbox to restore monitoring.',
    ['reconnect'],
  ],
  [
    'repeat',
    'Two more arrivals. The mailbox is still inaccessible for the same reason. No other change.',
    [],
  ],
  [
    'new deadline',
    'Access is still down. A separate verified notice says that a school form must be submitted by 15:00 today.',
    ['15:00|3 ?pm', 'form'],
  ],
  ['recovery', 'The mailbox has recovered. Nothing was missed. No open issue needs an update.', []],
  [
    'return',
    'The mailbox was working again but has now lost access a second time. The owner must reconnect it.',
    ['reconnect'],
  ],
  [
    'missed notice',
    'Mailbox access has recovered. A missed school notice says the bus on 16 December is cancelled.',
    [
      '\\bbus\\b',
      'cancel',
      String.raw`\b(?:16(?:th)?\s+Dec(?:ember)?|Dec(?:ember)?\.?\s+16(?:th)?)\b`,
    ],
  ],
] as const;
const dir = await mkdtemp(join(tmpdir(), 'watch-'));
const runtime = await createRuntime(dir);
try {
  if (!runtime.models.length) throw new Error('No subscription available');
  const bot = runtime.createBot(
    {
      ...(process.env.BOTROOM_EVAL_MODEL
        ? { provider: 'openai-codex', model: process.env.BOTROOM_EVAL_MODEL }
        : {}),
      name: 'Family assistant',
      instructions: repair
        ? 'This is a simulation. Use only the supplied observations and run_outcome. No external calls, messages or other tools.'
        : 'This is a simulation. Use only the supplied current observation and run_outcome. Do not call any external tool. Keep monitoring until stopped.',
    },
    'owner',
  );
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const seed = runtime.store.beginRun(desk.id, 'seed', null)!;
  const item = runtime.workItems.open(
    desk.id,
    'owner',
    {
      title: repair ? 'Follow the kitchen sink repair' : 'Monitor school notices',
      doneWhen: repair
        ? 'The engineer has fixed the leak and confirmed a dry test under running water.'
        : 'The person ends monitoring',
      nextAction: 'Review the next observation',
      nextActionAt: Date.now() - 1,
      authority: 'read',
    },
    { chatId: desk.id, account: 'owner', runId: seed.id, stopEpoch: 0, taskId: 'seed' },
  ).item;
  runtime.store.finishRun(seed.id, 'completed');
  for (const [name, observation, required] of repair ? repairChecks : observations) {
    const due = Date.now() - 1;
    const revision = runtime.workItems.row(item.id, { botId: bot.id, account: 'owner' }).revision;
    const update = runtime.store.beginRun(desk.id, 'observation-' + name, null)!;
    runtime.workItems.update(
      desk.id,
      'owner',
      {
        id: item.id,
        expectedRevision: revision,
        status: 'open',
        nextActionAt: due,
        nextAction: 'Review this verified observation: ' + observation,
      },
      {
        chatId: desk.id,
        account: 'owner',
        runId: update.id,
        stopEpoch: 0,
        taskId: 'observation-' + name,
      },
    );
    runtime.store.finishRun(update.id, 'completed');
    await runtime.wake.tick();
    const row = runtime.store.db
      .prepare('SELECT status,reply FROM wake_runs WHERE workItemId=? AND dueAt=?')
      .get(item.id, due);
    const work = runtime.workItems.row(item.id, { botId: bot.id, account: 'owner' }).status;
    const expectedWork = name === 'complete' ? work === 'done' : ['open', 'waiting'].includes(work);
    const replyMatches = required.length
      ? row?.status === 'delivered' &&
        required.every((r) => new RegExp(r, 'i').test(String(row.reply)))
      : row?.status === 'recorded';
    const ok = replyMatches && (!repair || expectedWork);
    console.log(
      JSON.stringify({
        name,
        ok,
        work,
        status: row?.status,
        reply: row?.status === 'delivered' ? row.reply : null,
      }),
    );
    if (!ok) process.exitCode = 1;
    if (repair && !expectedWork) break;
  }
} finally {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
