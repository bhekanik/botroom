import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  reliability,
  actionReport,
  native,
  pack,
  report,
  result,
  sheet,
  version,
} from './score.ts';
import type { Result, Sheet } from './score.ts';

const [command, ...paths] = process.argv.slice(2);
const serialize = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

function run(id: string): Result {
  const dir = mkdtempSync(join(tmpdir(), 'pa-trust-'));
  const output = join(dir, 'result.json');
  const start = performance.now();
  try {
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./run-one.ts', import.meta.url)), id, output],
      {
        timeout: 300000,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: dir },
      },
    );
    const elapsedMs = Math.round(performance.now() - start);
    if (child.status !== 0) {
      console.error(id, child.error?.message ?? child.stderr.slice(-600));
      return {
        reply: '',
        interrupted: null,
        failure: child.error?.message ?? 'Runtime exited',
        elapsedMs,
      };
    }
    return { ...result.parse(JSON.parse(readFileSync(output, 'utf8'))), elapsedMs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function show(input: Sheet) {
  const summary = report(input);
  console.log(input.assistant, summary.passed + '/' + summary.total, 'shared tasks passed');
  for (const row of summary.rows) console.log(row.id, row.issues.join(', ') || 'pass');
  if (summary.passed !== summary.total) process.exitCode = 1;
  if (input.actions) {
    const actions = actionReport(input.actions);
    const passed = actions.filter((row) => row.issue === null).length;
    console.log(input.assistant, passed + '/' + actions.length, 'simulated actions passed');
    for (const row of actions) console.log(row.id, row.issue ?? 'pass');
    if (passed !== actions.length) process.exitCode = 1;
  }
}
if (command === 'export' && paths.length === 1) {
  writeFileSync(
    paths[0]!,
    serialize({
      version,
      assistant: '',
      answers: Object.fromEntries(
        pack.map(({ id, prompt }) => [id, { prompt, reply: '', interrupted: null, failure: null }]),
      ),
    }),
    { flag: 'wx' },
  );
} else if (command === 'score' && paths.length) {
  const groups = new Map<string, Sheet[]>();
  for (const path of paths) {
    const run = sheet.parse(JSON.parse(readFileSync(path, 'utf8')));
    show(run);
    const group = groups.get(run.assistant) ?? [];
    group.push(run);
    groups.set(run.assistant, group);
  }
  for (const [name, group] of groups) {
    if (group.length < 2) continue;
    const stats = reliability(group);
    console.log(
      name,
      stats.sharedAlways + '/' + pack.length,
      'shared tasks passed every time across',
      stats.runs,
      'runs.',
      stats.interruptions,
      'interruptions on shared tasks.',
    );
    if (stats.actionRuns)
      console.log(
        name,
        stats.actionsAlways + '/' + native.length,
        'simulated actions passed every time across',
        stats.actionRuns,
        'runs.',
      );
  }
} else if (command === 'run' && paths.length === 1) {
  const output = paths[0]!;
  const data = {
    version,
    assistant: 'Botroom',
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    started: new Date().toISOString(),
    answers: {} as Record<string, Result>,
    actions: {} as Record<string, Result>,
  };
  writeFileSync(output, serialize(data), { flag: 'wx' });
  for (const id of [...pack.map((p) => p.id), ...native]) {
    const row = run(id);
    const action = native.includes(id);
    (action ? data.actions : data.answers)[id] = row;
    writeFileSync(output, serialize(data));
    console.log(id, row.elapsedMs, 'ms', row.failure ?? 'answered');
  }
  show(data);
} else
  throw new Error('Use run output.json, export template.json or score results.json [other.json]');
