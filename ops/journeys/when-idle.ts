import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { STATE, journeysActive, paths, writeAtomic } from './queue.ts';

const args = process.argv.slice(2);
let waitSeconds = 3600;
if (args[0] === '--wait') {
  waitSeconds = Number(args[1]);
  args.splice(0, 2);
}
if (args[0] === '--') args.shift();
if (!args.length || !Number.isFinite(waitSeconds) || waitSeconds < 0) {
  console.error('usage: when-idle.mjs [--wait <seconds>] -- <command> [args...]');
  process.exit(2);
}

const state = process.env.BOTROOM_JOURNEYS_STATE || STATE;
const mark = join(paths(state).other, String(process.pid));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const POLL_MS = Number(process.env.BOTROOM_WHEN_IDLE_POLL_MS || 10_000);
const deadline = Date.now() + waitSeconds * 1000;

let told = false;
for (;;) {
  if (!journeysActive(state)) {
    writeAtomic(mark, `${new Date().toISOString()} ${args.join(' ').slice(0, 200)}\n`);
    if (!journeysActive(state)) break;
    rmSync(mark, { force: true });
  }
  if (Date.now() >= deadline) {
    console.error('when-idle: release journeys still hold this machine; gave up.');
    process.exit(75);
  }
  if (!told) {
    console.error(
      'when-idle: release journeys are running on this machine; waiting for them to finish.',
    );
    told = true;
  }
  await sleep(POLL_MS);
}

const clear = () => rmSync(mark, { force: true });
const child = spawn(args[0]!, args.slice(1), { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, () => {
    try {
      child.kill(signal);
    } catch {}
  });
child.on('error', (error) => {
  clear();
  console.error(`when-idle: ${error.message}`);
  process.exit(127);
});
child.on('close', (code, signal) => {
  clear();
  process.exit(signal ? 128 : (code ?? 1));
});
