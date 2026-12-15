import { randomUUID } from 'node:crypto';
import { writeDeliveryReceipt } from '../../server/work/delivery-receipts.ts';
import type { createRuntime } from '../../server/runtime/compose.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;

const HOUR = 3_600_000;

export async function seedUnattendedTruth(runtime: Runtime): Promise<void> {
  const db = runtime.store.db;
  const now = Date.now();
  const bot = runtime.createBot(
    { name: 'Ledger', instructions: 'Keeps the household paperwork moving.' },
    'owner',
  );
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const seed = runtime.store.beginRun(desk.id, 'seed', null)!;
  const open = (title: string, nextAction: string) =>
    runtime.workItems.open(
      desk.id,
      'owner',
      { title, doneWhen: 'It is finished', nextAction, authority: 'read' },
      { chatId: desk.id, account: 'owner', runId: seed.id, stopEpoch: 0, taskId: `seed-${title}` },
    ).item;
  const council = open('Chase the council receipt', 'Check the council portal');
  const permit = open('Renew the parking permit', 'Print the form');
  open('Book the boiler service', 'Pick a date');
  runtime.store.finishRun(seed.id, 'completed');

  const wake = (id: string, itemId: string, at: number, runId: string | null) => {
    db.prepare(
      'INSERT INTO wake_runs (id, workItemId, botId, account, dueAt, deskChatId, runId, status, created) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(id, itemId, bot.id, 'owner', at, desk.id, runId, 'failed', at);
  };
  db.prepare(
    "INSERT INTO run_failures (runId, kind, provider) VALUES ('seed-run-quota','quota','openai')",
  ).run();
  wake('seed-wake-quota', council.id, now - 2 * HOUR, 'seed-run-quota');
  writeDeliveryReceipt(db, {
    source: 'wake',
    sourceId: 'seed-wake-quota',
    chatId: desk.id,
    failure: 'quota',
    now: now - 2 * HOUR,
  });

  db.prepare(
    "INSERT INTO execution_jobs (id, requestKey, botId, chatId, input, requirements, status, reason, deadline, created, updated, workItem, reasonCode) VALUES ('seed-job','seed-job',?,?,'{}','[]','failed','The computer went away',?,?,?,?,'worker_offline')",
  ).run(bot.id, desk.id, now, now - 3 * HOUR, now - 3 * HOUR, permit.id);

  const friday = runtime.automation.create(
    {
      chatId: desk.id,
      prompt: 'Send the Friday brief to the household.',
      spec: { type: 'daily', time: '16:00', timezone: 'Europe/London' },
    },
    { reviewed: true, account: 'owner' },
  );
  db.prepare(
    "INSERT INTO constraints(id,botId,account,text,kind,source,status,revision,created,updated,targetKind,targetId) VALUES ('seed-rule',?,'owner','Do not send the Friday brief while I am away','do_not','user','active',1,1,1,'schedule',?)",
  ).run(bot.id, friday.id);

  const portal = runtime.automation.create(
    {
      chatId: desk.id,
      prompt: 'Check the council portal for a reply.',
      spec: { type: 'interval', minutes: 120 },
    },
    { reviewed: true, account: 'owner' },
  );
  const scheduleRun = (requestId: string, at: number, status: string) =>
    db
      .prepare(
        'INSERT INTO schedule_runs (requestId, scheduleId, deliveryChatId, taskChatId, account, scope, scheduleState, prompt, model, status, created, botId, chatId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        requestId,
        portal.id,
        desk.id,
        randomUUID(),
        'owner',
        '',
        '{}',
        'x',
        'fixture',
        status,
        at,
        bot.id,
        desk.id,
      );
  scheduleRun('seed-run-ok', now - 30 * 60_000, 'delivered');
  writeDeliveryReceipt(db, {
    source: 'schedule',
    sourceId: 'seed-run-ok',
    chatId: desk.id,
    result: 'delivered',
    now: now - 30 * 60_000,
  });
  db.prepare(
    "INSERT INTO run_failures (runId, kind, provider) VALUES ('seed-run-outage','outage','openrouter')",
  ).run();
  scheduleRun('seed-run-outage', now - 10 * 60_000, 'failed');
  db.prepare('UPDATE schedule_runs SET runId=? WHERE requestId=?').run(
    'seed-run-outage',
    'seed-run-outage',
  );
  writeDeliveryReceipt(db, {
    source: 'schedule',
    sourceId: 'seed-run-outage',
    chatId: desk.id,
    failure: 'outage',
    now: now - 10 * 60_000,
  });
}
