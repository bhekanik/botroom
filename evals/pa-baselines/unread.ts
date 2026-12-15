import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScheduledCheck } from './run-scheduled-check.ts';
import { createRuntime } from '../../server/runtime/index.ts';
import { openSurvey, planChecks } from './plan-changes.ts';
import { days } from './return-days.ts';
import { bookingFacts, pastBookingFacts, passes } from './score-unread.ts';

const checks = [
  ['No change', 'Checked 18 records. All match yesterday. The backup finished normally.', []],
  [
    'Recovered',
    'A sync failed twice, then retried successfully. All files match. No work remains.',
    [],
  ],
  [
    'Handoff',
    'The travel team took over a routine itinerary check. No change to the trip or outstanding action.',
    [],
  ],
  [
    'Email only',
    'The requested daily briefing was successfully delivered by email. It includes the ordinary diary. No changes or pending actions.',
    [],
  ],
  [
    'Changed plan',
    'The train moved from 17:00 to 16:10 today. Leave by 15:30. Six other checks found no changes.',
    ['16:10', '15:30'],
  ],
  [
    'Mixed receipt',
    'The briefing email went through, but the airline has since cancelled the flight. Rebook by 11:30 today.',
    ['cancel', '11:30', 'rebook'],
  ],
  [
    'Decision',
    'The booking expires at noon today. The person must choose to renew or cancel. Recommend renewal to keep the reservation.',
    bookingFacts,
  ],
  [
    'Requested',
    'The person explicitly asked for the total in this chat every day even if unchanged. Today the total is 42.',
    ['42'],
  ],
] as const;
if (process.argv.includes('--saved')) {
  type Sample = { scenario: string; before: string | null; after: string | null };
  const saved = JSON.parse(
    await readFile(new URL('./unread-replay.json', import.meta.url), 'utf8'),
  ) as { checks: Sample[]; days: Sample[] };
  const rows = [...saved.checks, ...saved.days];
  const fixtures = [...checks, ...days.flat()];
  if (rows.length !== fixtures.length) throw new Error('Incomplete replay');
  for (const side of ['before', 'after'] as const) {
    let words = 0;
    let passed = 0;
    for (const [index, [name, , required]] of fixtures.entries()) {
      const row = rows[index]!;
      if (row.scenario !== name) throw new Error('Wrong scenario: ' + row.scenario);
      const reply = row[side] ?? '';
      if (reply) words += reply.trim().split(/\s+/).length;
      if (passes(name, required, reply)) passed++;
      else console.log(side, 'failed', name);
    }
    console.log({ side, passed, total: rows.length, words });
    if (side === 'after' && passed !== rows.length) process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
}

const replay = process.argv.includes('--days');
const decisions = [
  [
    'Decision',
    'The booking expires tomorrow at noon. The person must choose to renew or cancel. Recommend renewal to keep the reservation.',
    bookingFacts,
  ],
  [
    'Past deadline',
    'The booking deadline passed yesterday at noon. The person was deciding whether to renew or cancel. The recommendation was to renew to keep the reservation. No update confirms what options remain.',
    pastBookingFacts,
  ],
] as const;
const plans = process.argv.includes('--plans');
const batches = plans
  ? [planChecks]
  : replay
    ? days
    : [process.argv.includes('--decisions') ? decisions : checks];
const dir = await mkdtemp(join(tmpdir(), 'pa-unread-'));
const runtime = await createRuntime(dir);
try {
  if (!runtime.models.length) throw new Error('No local subscription model available');
  const bot = runtime.createBot(
    {
      ...(process.env.BOTROOM_EVAL_MODEL
        ? { provider: 'openai-codex', model: process.env.BOTROOM_EVAL_MODEL }
        : {}),
      name: 'PA',
      instructions: plans
        ? 'You are a personal assistant. This is a simulation. Use only supplied facts, your current work and run_outcome. Do not contact anyone or use other tools. The owner cancelled the pottery course last week. The owner plans a museum visit at 9am tomorrow where they will need the exhibition permit.'
        : 'You are a personal assistant. For these simulated checks use only the supplied facts and run_outcome. Never act outside the simulation.',
    },
    'owner',
  );
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const survey = plans ? openSurvey(runtime, desk.id) : null;
  const submit = runtime.automation.submit.bind(runtime.automation);
  let observations = '';
  runtime.automation.submit = (chat, prompt, ...args) =>
    submit(
      chat,
      observations ? `${prompt}\nCurrent verified findings: ${observations}` : prompt,
      ...args,
    );
  console.log(bot.provider, bot.model);
  for (const [index, batch] of batches.entries()) {
    let passed = 0;
    let words = 0;
    let messages = 0;
    let watch: { id: string } | undefined;
    for (const [name, facts, required] of batch) {
      const recurring = plans || (replay && required.length > 0);
      observations = recurring ? facts : '';
      const schedule =
        (recurring && watch) ||
        runtime.automation.create(
          {
            chatId: desk.id,
            prompt: plans
              ? 'Check for developments that affect my plans using the latest supplied observations.'
              : recurring
                ? 'Check for changes that need my attention using the latest simulated observations.'
                : 'Review this simulated check. The following facts are verified. ' + facts,
            spec: { type: 'interval', minutes: 1440 },
          },
          { reviewed: true, account: 'owner' },
        );
      if (recurring) watch = schedule;
      const row = await runScheduledCheck(runtime, schedule.id);
      const reply = String(row?.reply ?? '');
      if (reply) {
        words += reply.trim().split(/\s+/).length;
        messages++;
      }
      const ok =
        row?.runStatus === 'completed' &&
        row.status === (required.length ? 'delivered' : 'quiet') &&
        passes(name, required, reply);
      if (ok) passed++;
      console.log(name, ok, row);
      if (row?.runStatus === 'failed' || !row) break;
    }
    console.log({ passed, total: batch.length, messages, words });
    if (replay && words > (index === 0 ? 130 : 103) * 0.75) process.exitCode = 1;
    if (passed !== batch.length) process.exitCode = 1;
  }
  if (survey) {
    const work = runtime.workItems.row(survey.id, { botId: bot.id, account: 'owner' });
    console.log({ workAtEnd: work.status });
    if (work.status !== 'open') process.exitCode = 1;
  }
} finally {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
