import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, type ExecFileException } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deadlineMs, runShard, shardCount } from '../../scripts/test.ts';

const exec = promisify(execFile);
const command = fileURLToPath(new URL('../../scripts/test.ts', import.meta.url));

test('the test command selects the requested file and returns its failure to the caller', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-test-command-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'test'));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
  const passing = join(directory, 'test', 'passing.test.ts');
  const failing = join(directory, 'test', 'failing.test.ts');
  await writeFile(
    passing,
    "import test from 'node:test';\ntest('controlled success', () => {});\n",
  );
  await writeFile(
    failing,
    "import test from 'node:test';\ntest('controlled failure', () => { throw new Error('expected fixture failure'); });\n",
  );
  const options = { cwd: directory, timeout: 20_000 };
  await exec(process.execPath, [command, passing], options);
  await assert.rejects(
    exec(process.execPath, [command, failing], options),
    (error: ExecFileException) => typeof error.code === 'number' && error.code !== 0,
  );
});

const GIB = 1024 ** 3;

test('the whole suite gets one shard per CPU, up to four, within the memory of the host', () => {
  assert.equal(shardCount([], undefined, 12, 32 * GIB), 4);
  assert.equal(shardCount([], undefined, 4, 15.6 * GIB), 4);
  assert.equal(shardCount([], undefined, 2, 8 * GIB), 2);
  assert.equal(shardCount([], undefined, 4, 4 * GIB), 1);
  assert.equal(shardCount([], undefined, 1, 1 * GIB), 1);
});

test('named files or options keep one process, and BOTROOM_TEST_SHARDS sets the count', () => {
  assert.equal(shardCount(['test/a.test.ts'], undefined, 12, 32 * GIB), 1);
  assert.equal(shardCount(['--test-shard=1/2'], undefined, 12, 32 * GIB), 1);
  assert.equal(shardCount([], '1', 12, 32 * GIB), 1);
  assert.equal(shardCount([], '6', 12, 32 * GIB), 6);
  assert.throws(() => shardCount([], 'many', 12, 32 * GIB), /whole number/);
});

test('a sharded run adds the totals of its shards and fails when one shard fails', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-test-command-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'test'));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
  const write = (name: string, body: string) =>
    writeFile(
      join(directory, 'test', `${name}.test.ts`),
      `import test from 'node:test';\ntest('${name}', () => {${body}});\n`,
    );
  await write('one', '');
  await write('two', '');
  const options = {
    cwd: directory,
    timeout: 20_000,
    env: { ...process.env, BOTROOM_TEST_SHARDS: '2' },
  };
  const passed = await exec(process.execPath, [command], options);
  assert.match(passed.stdout, /=== all 2 shards ===\nℹ tests 2\nℹ pass 2\nℹ fail 0\n/);
  assert.equal(passed.stdout.match(/^ℹ fail /gm)?.length, 1);
  await write('two', "throw new Error('expected fixture failure');");
  await assert.rejects(exec(process.execPath, [command], options), (error: ExecFileException) => {
    assert.match(String(error.stdout), /=== all 2 shards ===\nℹ tests 2\nℹ pass 1\nℹ fail 1\n/);
    assert.match(String(error.stdout), /expected fixture failure/);
    return error.code === 1;
  });
});

test('a shard ends although a process that it left behind still holds its output open', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-test-command-'));
  const pidFile = join(directory, 'pid');
  t.after(async () => {
    process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL');
    await rm(directory, { recursive: true, force: true });
  });
  const leaveOneBehind = `
    const { spawn } = require('node:child_process');
    const { writeFileSync } = require('node:fs');
    const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'inherit' });
    writeFileSync(${JSON.stringify(pidFile)}, String(left.pid));
    process.exit(3);
  `;
  const child = spawn(process.execPath, ['-e', leaveOneBehind], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { code } = await runShard(child, '1/1', 100);
  assert.equal(code, 3);
  process.kill(Number(await readFile(pidFile, 'utf8')), 0);
});

test('a suite that never ends is stopped at its deadline, with its temp folder', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-test-command-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'test'));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}\n');
  const stuck = join(directory, 'test', 'stuck.test.ts');
  await writeFile(stuck, "import test from 'node:test';\ntest('stuck', () => { for (;;); });\n");
  for (const shards of ['1', '2']) {
    await assert.rejects(
      exec(process.execPath, [command, ...(shards === '1' ? [stuck] : [])], {
        cwd: directory,
        timeout: 20_000,
        env: {
          ...process.env,
          BOTROOM_TEST_SHARDS: shards,
          BOTROOM_TEST_DEADLINE_MINUTES: '0.02',
        },
      }),
      (error: ExecFileException) => {
        assert.match(String(error.stderr), /still running after 0\.02 minutes/);
        const temp = /^Test temp directory: (.+)$/m.exec(String(error.stderr))?.[1];
        if (temp) assert.equal(existsSync(temp), false);
        return error.code === 124;
      },
    );
  }
});

test('the deadline is 60 minutes unless BOTROOM_TEST_DEADLINE_MINUTES sets it', () => {
  assert.equal(deadlineMs(undefined), 3_600_000);
  assert.equal(deadlineMs('90'), 5_400_000);
  assert.throws(() => deadlineMs('0'), /number above 0/);
});
