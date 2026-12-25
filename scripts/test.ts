import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, statfsSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseTotals, sumTotals } from '../ops/release/verdicts.ts';

const RAM_DISK = '/dev/shm';
const GIB = 1024 ** 3;
const RAM_NEEDED = 2 * GIB;
const MEMORY_PER_SHARD = 3 * GIB;
const MAX_SHARDS = 4;
const OUTPUT_GRACE_MS = 5_000;
const DEADLINE_MINUTES = 60;
const TIMED_OUT = 124;
const SUITE = ['test/**/*.test.mjs', 'test/**/*.test.ts'];
const TOTAL_LINES = /^ℹ (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) [0-9.]+\n/gm;
const FLAGS = ['--test', '--test-isolation=none', '--test-force-exit'];

function ramFree(path = RAM_DISK) {
  try {
    const fs = statfsSync(path);
    return fs.bavail * fs.bsize;
  } catch {
    return 0;
  }
}

function suiteTemp(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, free: number) {
  if (env.BOTROOM_TEST_TMPDIR) return null;
  if (platform !== 'linux' || free < RAM_NEEDED) return null;
  return RAM_DISK;
}

function testArgs(argv: readonly string[]) {
  const files = argv.filter((arg) => !arg.startsWith('-'));
  const options = argv.filter((arg) => arg.startsWith('-'));
  return [...FLAGS, ...options, ...(files.length ? files : SUITE)];
}

export function shardCount(
  argv: readonly string[],
  requested: string | undefined,
  cpus: number,
  memory: number,
) {
  if (requested !== undefined) {
    const count = Number(requested);
    if (!Number.isInteger(count) || count < 1) {
      throw new Error('BOTROOM_TEST_SHARDS must be a whole number of 1 or more');
    }
    return count;
  }
  if (argv.length) return 1;
  return Math.max(1, Math.min(MAX_SHARDS, cpus, Math.floor(memory / MEMORY_PER_SHARD)));
}

export function deadlineMs(requested: string | undefined) {
  const minutes = requested === undefined ? DEADLINE_MINUTES : Number(requested);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error('BOTROOM_TEST_DEADLINE_MINUTES must be a number above 0');
  }
  return minutes * 60_000;
}

export async function runShard(child: ChildProcess, label: string, graceMs = OUTPUT_GRACE_MS) {
  const chunks: Buffer[] = [];
  child.stdout!.on('data', (chunk: Buffer) => chunks.push(chunk));
  child.stderr!.on('data', (chunk: Buffer) => chunks.push(chunk));
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => resolve(status ?? 1));
    child.on('exit', (status) => setTimeout(() => resolve(status ?? 1), graceMs).unref());
  });
  child.stdout!.destroy();
  child.stderr!.destroy();
  const output = Buffer.concat(chunks).toString('utf8');
  process.stdout.write(
    `\n=== shard ${label} (exit ${code}) ===\n${output.replace(TOTAL_LINES, '')}`,
  );
  return { code, totals: parseTotals(output) };
}

async function run() {
  const argv = process.argv.slice(2);
  const shards = shardCount(
    argv,
    process.env.BOTROOM_TEST_SHARDS,
    availableParallelism(),
    totalmem(),
  );
  const root = suiteTemp(process.env, process.platform, ramFree());
  const temp = root ? mkdtempSync(join(root, 'botroom-test-')) : null;
  const base = process.env;
  const env = temp ? { ...base, TMPDIR: temp, BOTROOM_TEST_TMPDIR: temp } : base;
  if (temp) console.error(`Test temp directory: ${temp}`);
  const children: ChildProcess[] = [];
  const start = (args: string[], stdio: 'inherit' | ['ignore', 'pipe', 'pipe']) => {
    const child = spawn(process.execPath, args, { env, stdio });
    children.push(child);
    return child;
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => children.forEach((child) => child.kill(signal)));
  }
  const limit = deadlineMs(process.env.BOTROOM_TEST_DEADLINE_MINUTES);
  let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
    for (const child of children) child.kill('SIGKILL');
  }, limit);
  try {
    if (shards === 1) {
      const child = start(testArgs(argv), 'inherit');
      process.exitCode = await new Promise<number>((resolve, reject) => {
        child.on('error', reject);
        child.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
      });
      return;
    }
    console.log(`Running the suite in ${shards} shards. Each prints when it ends.`);
    const results = await Promise.all(
      Array.from({ length: shards }, (_, index) => {
        const label = `${index + 1}/${shards}`;
        const args = testArgs([...argv, `--test-shard=${label}`]);
        return runShard(start(args, ['ignore', 'pipe', 'pipe']), label);
      }),
    );
    const totals = sumTotals(results.map((result) => result.totals));
    console.log(`\n=== all ${shards} shards ===`);
    for (const name of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'] as const) {
      console.log(`ℹ ${name} ${totals[name]}`);
    }
    console.log(`ℹ duration_ms ${totals.duration_ms}`);
    if (!totals.complete) console.error('A shard printed no totals line.');
    process.exitCode = totals.ok ? (results.find(({ code }) => code !== 0)?.code ?? 0) : 1;
  } finally {
    clearTimeout(deadline);
    if (expired) {
      console.error(
        `The suite was still running after ${limit / 60_000} minutes, so it was stopped. BOTROOM_TEST_DEADLINE_MINUTES changes the limit.`,
      );
      process.exitCode = TIMED_OUT;
    }
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) await run();
