import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile, access, utimes } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireCoordinatorLock } from '../../server/store/coordinator-lock.ts';
import type { TestContext } from 'node:test';

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );
async function setup(t: TestContext) {
  const dir = await mkdtemp(join(process.env.BOTROOM_TEST_TMPDIR || tmpdir(), 'q2-lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'coordinator.lock');
}
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise((resolve) => child.once('exit', resolve));
  return child.pid;
}

test('a lock held by a live process refuses, and so does one we cannot signal (EPERM), cannot read or cannot write', async (t) => {
  const path = await setup(t);
  await writeFile(path, String(process.ppid));
  await assert.rejects(acquireCoordinatorLock(path, { log() {} }), /Another coordinator owns/);
  await writeFile(path, '999999');
  const denied = () => {
    throw Object.assign(new Error('nope'), { code: 'EPERM' });
  };
  await assert.rejects(
    acquireCoordinatorLock(path, { kill: denied, log() {} }),
    /Another coordinator owns/,
  );
  assert.equal(await readFile(path, 'utf8'), '999999');
  await writeFile(path, 'not a pid');
  await assert.rejects(acquireCoordinatorLock(path, { log() {} }), /invalid/);
  assert.equal(await readFile(path, 'utf8'), 'not a pid', 'unreadable content is left to inspect');
  if (process.getuid?.() === 0) return;
  await rm(path);
  await chmod(`${path}.held`, 0o444);
  await assert.rejects(
    acquireCoordinatorLock(path, { log() {} }),
    /can't write it, so its lock would exclude no one/,
  );
  assert.equal(await exists(path), false, 'a read-only lock is never taken');
});

test("a lock written on another host is never judged by this host's process table (S1)", async (t) => {
  const path = await setup(t);
  await writeFile(path, `${await deadPid()} other-container`);
  await assert.rejects(acquireCoordinatorLock(path, { log() {} }), /other-container/);
  await writeFile(path, `${process.pid} other-container`);
  await assert.rejects(acquireCoordinatorLock(path, { log() {} }), /other-container/);
  assert.match(await readFile(path, 'utf8'), /other-container/);
  await writeFile(path, `${await deadPid()} ${hostname()}`);
  await (await acquireCoordinatorLock(path, { log() {} })).release();
  await writeFile(path, `${process.pid} ${hostname()}`);
  await (await acquireCoordinatorLock(path, { log() {} })).release();
  const first = await acquireCoordinatorLock(path, { pid: 1, hostname: 'container-a', log() {} });
  await assert.rejects(
    acquireCoordinatorLock(path, { pid: 1, hostname: 'container-b', log() {} }),
    /container-a/,
  );
  await first.release();
});

async function abandonedGuard(path: string, text: string, ageMs = 0) {
  await writeFile(`${path}.takeover`, text);
  if (ageMs) {
    const when = new Date(Date.now() - ageMs);
    await utimes(`${path}.takeover`, when, when);
  }
}

function starter(
  t: TestContext,
  path: string,
  { waitMs, die = false }: { waitMs?: number; die?: boolean } = {},
) {
  const module = new URL('../../server/store/coordinator-lock.ts', import.meta.url).href;
  const options = waitMs === undefined ? '{ log() {} }' : `{ waitMs: ${waitMs}, log() {} }`;
  const script = `import { acquireCoordinatorLock } from ${JSON.stringify(module)};
    let lock;
    try { lock = await acquireCoordinatorLock(${JSON.stringify(path)}, ${options}); console.log('won'); }
    catch (error) { console.log('lost: ' + error.message); process.exit(0); }
    ${die ? "process.kill(process.pid, 'SIGKILL');" : ''}
    process.stdin.resume(); process.stdin.once('end', async () => { await lock.release(); process.exit(0); });`;
  const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = new Promise<string>((resolve) =>
    child.once('close', (code, signal) => resolve(`no output (exit ${code}, signal ${signal})`)),
  );
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  const result = new Promise<string>((resolve) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('\n')) resolve(out.trim());
    });
    void exited.then((silent) => resolve(out.trim() || silent));
  });
  return {
    pid: child.pid,
    result,
    async finish() {
      child.stdin.end();
      await exited;
    },
  };
}

function holdKernelLock(path: string) {
  const db = new DatabaseSync(`${path}.held`, { timeout: 0 });
  db.exec('BEGIN EXCLUSIVE');
  return db;
}

function fakeClock(start = Date.now()) {
  const clock = {
    time: start,
    now: () => clock.time,
    wait: async (ms: number) => {
      clock.time += ms;
    },
  };
  return clock;
}

test(
  'a coordinator killed while it holds the lock leaves nothing to reclaim (S2)',
  { timeout: 20000 },
  async (t) => {
    const path = await setup(t);
    const lines: string[] = [];
    await abandonedGuard(path, `${await deadPid()} ${hostname()}`, 60_000);
    const killed = starter(t, path, { die: true });
    assert.equal(await killed.result, 'won');
    await killed.finish();
    const lock = await acquireCoordinatorLock(path, {
      waitMs: 2000,
      log: (line) => lines.push(line),
    });
    assert.equal(await readFile(path, 'utf8'), `${process.pid} ${hostname()}`);
    assert.deepEqual(lines, [
      `Taking over stale coordinator.lock left by pid ${killed.pid}, which is no longer running.`,
    ]);
    await lock.release();
  },
);

test(
  'a starter facing a holder that never writes coordinator.lock gives up only after twice waitMs (R2N-2)',
  { timeout: 5000 },
  async (t) => {
    const path = await setup(t);
    const clock = fakeClock(5_000);
    const holder = holdKernelLock(path);
    t.after(() => holder.close());
    await assert.rejects(
      acquireCoordinatorLock(path, { waitMs: 1000, now: clock.now, wait: clock.wait, log() {} }),
      /holder may still be starting/,
    );
    assert.ok(
      clock.time >= 7_000 && clock.time < 8_000,
      `gave up after twice waitMs, then at once (${clock.time - 5_000} ms)`,
    );
    assert.equal(await exists(path), false, 'a refused starter never takes the lock');
  },
);

test(
  'a live holder keeps the data directory when its files are removed under it (guard reclaim race)',
  { timeout: 20000 },
  async (t) => {
    const path = await setup(t);
    const holder = starter(t, path);
    assert.equal(await holder.result, 'won');
    await rm(path);
    await rm(`${path}.takeover`, { force: true });
    const second = starter(t, path, { waitMs: 200 });
    const outcome = await second.result;
    await second.finish();
    assert.match(
      outcome,
      /^lost: .*holder may still be starting/,
      'a second live coordinator took the data directory',
    );
    await holder.finish();
    const third = starter(t, path);
    assert.equal(await third.result, 'won', 'the lock is free again once its holder exits');
    await third.finish();
  },
);

test(
  'separate processes racing on one stale lock produce exactly one winner',
  { timeout: 20000 },
  async (t) => {
    const path = await setup(t);
    await writeFile(path, String(await deadPid()));
    const children = Array.from({ length: 5 }, () => starter(t, path));
    const outcomes = await Promise.all(children.map((child) => child.result));
    await Promise.all(children.map((child) => child.finish()));
    assert.equal(outcomes.filter((o) => o === 'won').length, 1, outcomes.join(','));
    assert.equal(
      outcomes.filter((o) => /^lost: Another coordinator owns/.test(o)).length,
      4,
      outcomes.join(','),
    );
  },
);
