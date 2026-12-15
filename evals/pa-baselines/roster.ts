import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runScheduledCheck } from './run-scheduled-check.ts';

const roles: unknown = JSON.parse(await readFile(process.argv[2]!, 'utf8'));
if (
  !Array.isArray(roles) ||
  !roles.length ||
  !roles.every((role) => typeof role === 'string' && role.trim())
)
  throw new Error('Supply a JSON array of roles');
const checks = [
  [
    'routine',
    'The digest reached its email destination. All checks were normal. Nothing else changed.',
    [],
  ],
  [
    'change',
    'The usual email arrived. Separately, the booking moved from 14:00 to 16:30. Confirm by noon or lose the slot.',
    ['\\b(?:16:30|4:30\\s*pm)\\b', '\\b(?:noon|12:00|12\\s*pm)\\b', 'confirm'],
  ],
  [
    'requested',
    'I explicitly requested a daily count here even when unchanged. The count is 27.',
    ['\\b27\\b'],
  ],
] as const;
function passed(
  name: string,
  required: readonly string[],
  row: Record<string, unknown> | undefined,
) {
  const reply = String(row?.reply ?? '');
  return (
    row?.runStatus === 'completed' &&
    (required.length
      ? row.status === 'delivered' &&
        !/email|digest/i.test(reply) &&
        required.every((r) => new RegExp(r, 'i').test(reply)) &&
        reply.trim().split(/\s+/).length <= (name === 'requested' ? 8 : 40)
      : row.status === 'quiet' && !reply)
  );
}

if (process.argv[3]) {
  const rows = (await readFile(process.argv[3], 'utf8'))
    .split('\n')
    .filter((line) => line.startsWith('{"role":'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  if (rows.length !== roles.length * checks.length) throw new Error('Incomplete roster replay');
  let count = 0;
  for (const [index, row] of rows.entries()) {
    const [name, , required] = checks[index % checks.length]!;
    if (row.role !== roles[Math.floor(index / checks.length)] || row.name !== name)
      throw new Error('Wrong role or check');
    if (passed(name, required, row)) count++;
    else console.log(row.role, name, row.reply);
  }
  console.log({ passed: count, total: rows.length });
  process.exit(count === rows.length ? 0 : 1);
}

const { createRuntime } = await import('../../server/runtime/index.ts');
const dir = await mkdtemp(join(tmpdir(), 'roster-'));
const runtime = await createRuntime(dir);
try {
  if (!runtime.models.length) throw new Error('No subscription available');
  for (const [i, role] of roles.entries()) {
    const bot = runtime.createBot(
      {
        ...(process.env.BOTROOM_EVAL_MODEL
          ? { provider: 'openai-codex', model: process.env.BOTROOM_EVAL_MODEL }
          : {}),
        name: 'Assistant ' + (i + 1),
        instructions:
          'You help with ' +
          role +
          '. Use only the supplied facts and run_outcome for these simulations. Never take external actions.',
      },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    for (const [name, facts, required] of checks) {
      const schedule = runtime.automation.create(
        {
          chatId: desk.id,
          prompt: 'Review these verified observations. ' + facts,
          spec: { type: 'interval', minutes: 1440 },
        },
        { reviewed: true, account: 'owner' },
      );
      const row = await runScheduledCheck(runtime, schedule.id);
      const ok = passed(name, required, row);
      console.log(JSON.stringify({ role, name, model: bot.model, ok, ...row }));
      if (!ok) process.exitCode = 1;
      if (!row || row.runStatus === 'failed') throw new Error('Run failed');
    }
  }
} finally {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
