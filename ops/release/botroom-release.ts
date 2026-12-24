#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHost, loadConfig } from './host.ts';
import { STEPS, approvalProblem, cancel, rehearsalId, statusLines, tick } from './pipeline.ts';
import type { Run } from './run.ts';

const [command, arg] = process.argv.slice(2);
const config = loadConfig(process.env.BOTROOM_RELEASE_CONFIG);
const fullSha = (value: string | undefined): string => {
  if (!/^[0-9a-f]{40}$/.test(value ?? '')) {
    console.error('Give the full 40-character commit sha.');
    process.exit(2);
  }
  return value!;
};
const runFile = (sha: string) => join(config.stateDir, 'runs', sha.slice(0, 12), 'run.json');
const readRun = <T = Run>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
};
const currentRun = () => {
  const status = readRun<{ sha: string }>(join(config.stateDir, 'status.json'));
  return status ? readRun(runFile(status.sha)) : null;
};
const allRuns = () => {
  const dir = join(config.stateDir, 'runs');
  return existsSync(dir)
    ? (readdirSync(dir)
        .map((name) => readRun(join(dir, name, 'run.json')))
        .filter(Boolean) as Run[])
    : [];
};

switch (command) {
  case 'run':
  case 'run-now': {
    const stopAt = process.argv.indexOf('--stop-before');
    const stopBefore = command === 'run-now' && stopAt > 0 ? process.argv[stopAt + 1] : null;
    if (stopBefore && !(STEPS as string[]).includes(stopBefore)) {
      console.error(`--stop-before takes one of ${STEPS.join(', ')}`);
      process.exit(2);
    }
    const result = await tick(createHost(config), {
      ignorePause: command === 'run-now',
      stopBefore,
    });
    console.log(JSON.stringify(result));
    process.exit(0);
    break;
  }
  case 'status': {
    const outage = createHost(config).fetchOutage();
    if (outage)
      console.log(
        `Cannot fetch ${config.branch} since ${outage.since}, so no new release can start: ${outage.message.split('\n')[0]}`,
      );
    const run = currentRun();
    if (!run) {
      console.log('No run yet.');
      break;
    }
    for (const line of statusLines(run, allRuns())) console.log(line);
    if (existsSync(join(config.configDir, 'paused'))) console.log('Automatic releases are paused.');
    break;
  }
  case 'approve': {
    const sha = fullSha(arg);
    const run = readRun(runFile(sha));
    const problem = approvalProblem(run, currentRun());
    if (problem) {
      console.error(problem);
      process.exit(2);
    }
    mkdirSync(join(config.stateDir, 'approvals'), { recursive: true });
    writeFileSync(
      join(config.stateDir, 'approvals', sha),
      `${new Date().toISOString()} ${process.env.SUDO_USER || process.env.USER || 'root'}\nrehearsal ${rehearsalId(run)}\n`,
    );
    console.log('Approved. The next tick activates it.');
    break;
  }
  case 'cancel': {
    const result = await cancel(createHost(config), fullSha(arg));
    if (result.refused) {
      console.error(result.refused);
      process.exit(2);
    }
    console.log(
      result.state === 'cancelled'
        ? 'Cancelled. The next tick takes the head of main.'
        : 'Cancel requested. A tick is working on this run; it stops before its next step, unless it has started to switch by then. Read botroom-release status.',
    );
    break;
  }
  case 'retry': {
    const sha = fullSha(arg);
    rmSync(join(config.stateDir, 'runs', sha.slice(0, 12)), { recursive: true, force: true });
    rmSync(join(config.stateDir, 'cancels', sha), { force: true });
    console.log(
      'Forgotten. The next tick starts that commit again if it is still the head of main.',
    );
    break;
  }
  case 'pause':
    mkdirSync(config.configDir, { recursive: true });
    writeFileSync(join(config.configDir, 'paused'), `${new Date().toISOString()}\n`);
    console.log('Paused.');
    break;
  case 'resume':
    rmSync(join(config.configDir, 'paused'), { force: true });
    console.log('Resumed.');
    break;
  case 'history': {
    const file = join(config.stateDir, 'history.jsonl');
    console.log(existsSync(file) ? readFileSync(file, 'utf8').trim() : 'No releases yet.');
    break;
  }
  default:
    console.error(
      'usage: botroom-release run | run-now | status | approve <sha> | cancel <sha> | retry <sha> | pause | resume | history',
    );
    process.exit(2);
}
