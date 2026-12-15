import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statfsSync } from 'node:fs';
import { join } from 'node:path';

const RAM_DISK = '/dev/shm';
const RAM_NEEDED = 2 * 1024 ** 3;
const SUITE = ['test/**/*.test.mjs', 'test/**/*.test.ts'];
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

function run() {
  const root = suiteTemp(process.env, process.platform, ramFree());
  const temp = root ? mkdtempSync(join(root, 'botroom-test-')) : null;
  const base = process.env;
  const env = temp ? { ...base, TMPDIR: temp, BOTROOM_TEST_TMPDIR: temp } : base;
  if (temp) console.error(`Test temp directory: ${temp}`);
  const child = spawn(process.execPath, testArgs(process.argv.slice(2)), { env, stdio: 'inherit' });
  const clean = () => {
    if (temp) rmSync(temp, { recursive: true, force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => {
    clean();
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

if (import.meta.main) run();
