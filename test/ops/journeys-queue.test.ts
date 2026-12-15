import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  OTHER_WORK_FRESH_MS,
  answer,
  finishUnit,
  journeysActive,
  otherWork,
  containmentFailure,
  parseJourneys,
  paths,
  recoverInterrupted,
  runTmp,
  takeNext,
  withPhoneProof,
} from '../../ops/journeys/queue.ts';
import PhoneProof, { PHONE_PROOF_ENV, readPhonePassed } from '../../ops/journeys/phone-proof.ts';
import type { ReportedTest } from '../../ops/journeys/phone-proof.ts';
import type { TestContext } from 'node:test';

const A = 'a'.repeat(40),
  B = 'b'.repeat(40),
  C = 'c'.repeat(40);
const scratch = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'journeys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('asking for a new commit queues it once; a running or finished one is reported as it is', (t) => {
  const state = scratch(t);
  assert.deepEqual(answer(A, { state }), { sha: A, state: 'queued' });
  assert.deepEqual(answer(A, { state }), { sha: A, state: 'queued' });
  const p = paths(state);
  assert.deepEqual(takeNext(state), { sha: A, shard: null });
  writeFileSync(p.running, JSON.stringify({ sha: A, since: 'then' }));
  assert.deepEqual(answer(A, { state }), { sha: A, state: 'running', since: 'then' });
  rmSync(p.running);
  const done = {
    sha: A,
    state: 'done',
    ok: true,
    passed: 400,
    failed: 0,
    flaky: 0,
    skipped: 2,
    phonePassed: 3,
  };
  writeFileSync(join(p.results, `${A}.json`), JSON.stringify(done));
  assert.deepEqual(answer(A, { state }), done);
  assert.deepEqual(answer(A, { state, fresh: true }), done, 'a passed result is never re-run');
  assert.equal(takeNext(state), null);
  const { phonePassed: _, ...older } = done;
  writeFileSync(join(p.results, `${A}.json`), JSON.stringify(older));
  assert.deepEqual(answer(A, { state }), older);
  assert.deepEqual(
    answer(A, { state, fresh: true }),
    { sha: A, state: 'queued' },
    'a start runs a commit again when its pass has no phone count (D-1194)',
  );
});

test('a shard is its own unit: queued, reported and finished apart from the commit and its other shards', (t) => {
  const state = scratch(t);
  const p = paths(state);
  assert.deepEqual(answer(A, { state, shard: '2/3' }), { sha: A, shard: '2/3', state: 'queued' });
  assert.deepEqual(
    answer(A, { state, shard: '1/3', enqueue: false }),
    { sha: A, shard: '1/3', state: 'unknown' },
    'status queues nothing',
  );
  writeFileSync(p.running, JSON.stringify({ sha: A, shard: '2/3', since: 'then' }));
  assert.deepEqual(answer(A, { state, shard: '2/3' }), {
    sha: A,
    shard: '2/3',
    state: 'running',
    since: 'then',
  });
  assert.deepEqual(
    answer(A, { state }),
    { sha: A, state: 'queued' },
    'the whole set is another unit',
  );
  rmSync(p.running);
  writeFileSync(
    join(p.results, `${A}.2-3.json`),
    JSON.stringify({ sha: A, shard: '2/3', state: 'done', ok: true }),
  );
  assert.equal(answer(A, { state, shard: '2/3' }).state, 'done');
  assert.equal(answer(A, { state, shard: '3/3', enqueue: false }).state, 'unknown');
  answer(A, { state, shard: '3/3' });
  answer(B, { state, shard: '1/2' });
  answer(B, { state, shard: '2/2' });
  for (const [name, at] of [
    [A, 1000],
    [`${A}.2-3`, 1001],
    [`${A}.3-3`, 1002],
    [`${B}.1-2`, 2000],
    [`${B}.2-2`, 2001],
  ] as const)
    utimesSync(join(p.queue, name), at, at);
  assert.deepEqual(takeNext(state), { sha: B, shard: '2/2' });
  assert.deepEqual(
    readdirSync(p.queue),
    [`${B}.1-2`],
    'the newest commit keeps its other shard and replaces the older commit',
  );
  assert.deepEqual(takeNext(state), { sha: B, shard: '1/2' });
});

test('another heavy job makes the machine busy in its first minutes only, and a job whose process is gone does not', (t) => {
  const state = scratch(t),
    p = paths(state);
  writeFileSync(join(p.other, String(process.pid)), 'now a suite\n');
  assert.deepEqual(
    otherWork(state).map((job) => job.pid),
    [process.pid],
  );
  assert.deepEqual(answer(A, { state, maxLoad: 0.5, load: () => 0 }), {
    sha: A,
    state: 'busy',
    reason: 'other work',
  });
  assert.equal(takeNext(state), null);
  const later = () => Date.now() + OTHER_WORK_FRESH_MS + 1000;
  assert.deepEqual(answer(B, { state, maxLoad: 0.5, load: () => 0.9, clock: later }), {
    sha: B,
    state: 'busy',
    load: 0.9,
  });
  assert.equal(answer(B, { state, maxLoad: 0.5, load: () => 0.2, clock: later }).state, 'queued');
  rmSync(join(p.queue, B));
  rmSync(join(p.other, String(process.pid)));
  writeFileSync(join(p.other, '4194305'), 'then\n');
  assert.deepEqual(otherWork(state), []);
  assert.deepEqual(readdirSync(p.other), []);
  assert.equal(answer(A, { state, maxLoad: 0.5, load: () => 0 }).state, 'queued');
});

test('when-idle waits for the journeys, then runs the command with the machine marked busy and clears the mark', async (t) => {
  const state = scratch(t),
    p = paths(state);
  writeFileSync(p.running, JSON.stringify({ sha: A, since: 'then' }));
  assert.equal(journeysActive(state), true);
  const env = { ...process.env, BOTROOM_JOURNEYS_STATE: state, BOTROOM_WHEN_IDLE_POLL_MS: '20' };
  const waited = spawnSync(
    process.execPath,
    ['ops/journeys/when-idle.mjs', '--wait', '0', '--', process.execPath, '-e', 'process.exit(0)'],
    { env, encoding: 'utf8' },
  );
  assert.equal(waited.status, 75);
  assert.match(waited.stderr, /release journeys/);
  rmSync(p.running);
  const seen = join(state, 'seen');
  const script = `require('fs').writeFileSync(${JSON.stringify(seen)}, require('fs').readdirSync(${JSON.stringify(p.other)}).join(',')); process.exit(7)`;
  const ran = spawnSync(
    process.execPath,
    ['ops/journeys/when-idle.mjs', '--', process.execPath, '-e', script],
    { env, encoding: 'utf8' },
  );
  assert.equal(ran.status, 7, 'the exit code is the command’s');
  assert.match(readFileSync(seen, 'utf8'), /^\d+$/, 'the mark was there while the command ran');
  assert.deepEqual(readdirSync(p.other), [], 'the mark is cleared');
  answer(B, { state });
  assert.equal(journeysActive(state), true);
});

test('the gate answers only "want|start|status <sha> [k/n]"', (t) => {
  const state = scratch(t);
  const gate = (command: string, maxLoad = 'Infinity') =>
    spawnSync(
      process.execPath,
      [new URL('../../ops/journeys/gate.mjs', import.meta.url).pathname],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          BOTROOM_JOURNEYS_STATE: state,
          BOTROOM_JOURNEYS_MAX_LOAD: maxLoad,
          SSH_ORIGINAL_COMMAND: command,
        },
      },
    );
  const ok = gate(`want ${A}`);
  assert.equal(ok.status, 0);
  assert.deepEqual(JSON.parse(ok.stdout), { sha: A, state: 'queued' });
  assert.deepEqual(JSON.parse(gate(`start ${B} 2/3`).stdout), {
    sha: B,
    shard: '2/3',
    state: 'queued',
  });
  assert.deepEqual(JSON.parse(gate(`status ${C} 1/3`).stdout), {
    sha: C,
    shard: '1/3',
    state: 'unknown',
  });
  assert.deepEqual(
    JSON.parse(gate(`status ${C}`).stdout),
    { sha: C, state: 'unknown' },
    'status never queues',
  );
  assert.equal(
    JSON.parse(gate(`want ${C} 2/3`, '-1').stdout).state,
    'busy',
    'a machine over its load limit declines',
  );
  for (const bad of [
    '',
    'bash',
    `want ${A}; rm -rf ~`,
    `want ${A} extra`,
    `want ${A} 2/3 extra`,
    `want ${A} 0/3`,
    `want ${A} 4/3`,
    `want ${A} ../x`,
    'want abc',
    `run ${A}`,
  ]) {
    const refused = gate(bad);
    assert.equal(refused.status, 2, bad);
    assert.equal(JSON.parse(refused.stdout).state, 'refused');
  }
});

test('a Playwright run passes only with a clean exit, no failures and at least one passed journey', () => {
  const output = [
    '=== desktop-dark 1/3 ===',
    'Running 108 tests using 1 worker, shard 1 of 3',
    '  1 skipped',
    '  107 passed (9.1m)',
    '=== desktop-dark 2/3 ===',
    '  2 failed',
    '    [desktop-dark] › e2e/about-you.spec.ts:52:1 › “I’m vegetarian” is remembered with Undo ',
    '    [desktop-dark] › e2e/add-secret.spec.ts:50:1 › Add a secret: masked ',
    '  1 flaky',
    '    [desktop-dark] › e2e/x.spec.ts:1:1 › y ',
    '  104 passed (8.0m)',
  ].join('\n');
  const failed = parseJourneys(output, 1);
  assert.deepEqual(
    { ...failed, failing: failed.failing.length, flakyTests: failed.flakyTests.length },
    {
      passed: 211,
      failed: 2,
      flaky: 1,
      skipped: 1,
      shards: 2,
      failing: 2,
      flakyTests: 1,
      ok: false,
    },
  );
  assert.match(failed.flakyTests[0]!, /x\.spec\.ts:1:1/);
  assert.match(failed.failing[0]!, /about-you\.spec\.ts:52/);
  assert.equal(parseJourneys('  12 passed (1.0m)\n', 0).ok, true);
  assert.equal(
    parseJourneys('  12 passed (1.0m)\n', 1).ok,
    false,
    'a non-zero exit fails even with no failure line',
  );
  assert.equal(parseJourneys('Error: no tests found\n', 0).ok, false, 'no totals is a failure');
  assert.equal(parseJourneys('  3 did not run\n  9 passed (1.0m)\n', 0).ok, false);
});

test("a run's temporary folder leaves room for Chrome's socket under the 107-byte Unix limit", () => {
  const name = `${'f'.repeat(12)}-12-12`;
  for (const home of ['/home/alex', '/Users/alex', '/Users/alex', '/var/lib/botcomputers']) {
    const socket = `${runTmp(name, home)}/org.chromium.Chromium.XXXXXX/SingletonSocket`;
    assert.ok(Buffer.byteLength(socket) <= 107, `${socket} is ${Buffer.byteLength(socket)} bytes`);
  }
});

test('a journey that passed on its retry is flaky, not failed, and its title is kept (D-705)', () => {
  const output = [
    '  1 flaky',
    '    [desktop-dark] › e2e/doctor.spec.ts:33:1 › a failed reply is retried by itself',
    '',
    '  58 passed (2.1m)',
  ].join('\n');
  const parsed = parseJourneys(output, 0);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.failed, 0);
  assert.equal(parsed.flaky, 1);
  assert.deepEqual(parsed.flakyTests, [
    '[desktop-dark] › e2e/doctor.spec.ts:33:1 › a failed reply is retried by itself',
  ]);
  const failed = parseJourneys(
    [
      '  1 failed',
      '    [desktop-dark] › e2e/doctor.spec.ts:33:1 › a failed reply',
      '',
      '  58 passed (2.1m)',
    ].join('\n'),
    1,
  );
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.flakyTests, []);
});

test('start-up queues a cut-off run again with its first start time, and leaves a run that has a result or a queue file alone', (t) => {
  const state = scratch(t);
  const p = paths(state);
  assert.equal(recoverInterrupted(state), null, 'nothing was running');
  writeFileSync(p.running, JSON.stringify({ sha: A, shard: '1/2', since: 'first start', pid: 1 }));
  assert.deepEqual(recoverInterrupted(state), { sha: A, shard: '1/2' });
  assert.equal(readFileSync(join(p.queue, `${A}.1-2`), 'utf8'), 'first start\n');
  assert.equal(existsSync(p.running), false);
  writeFileSync(p.running, JSON.stringify({ sha: B, since: 'x', pid: 1 }));
  writeFileSync(join(p.results, `${B}.json`), JSON.stringify({ sha: B, state: 'done', ok: true }));
  assert.equal(
    recoverInterrupted(state),
    null,
    'a run that finished before the cut is not run again',
  );
  assert.equal(existsSync(join(p.queue, B)), false);
  writeFileSync(p.running, JSON.stringify({ sha: C, since: 'old', pid: 1 }));
  writeFileSync(join(p.queue, C), 'asked again\n');
  assert.equal(recoverInterrupted(state), null);
  assert.equal(
    readFileSync(join(p.queue, C), 'utf8'),
    'asked again\n',
    'the newer request keeps its time',
  );
  assert.equal(existsSync(p.running), false);
  writeFileSync(p.running, 'not json');
  assert.equal(
    recoverInterrupted(state),
    null,
    'an unreadable running file is cleared, not trusted',
  );
  assert.equal(existsSync(p.running), false);
});

test('a runner that dies right after taking a unit or cannot save a result loses nothing: the take names it running, and start-up queues it again', (t) => {
  const state = scratch(t);
  const p = paths(state);
  answer(A, { state, shard: '1/2' });
  assert.deepEqual(takeNext(state, { now: () => 'T0', pid: 42 }), { sha: A, shard: '1/2' });
  assert.deepEqual(
    answer(A, { state, shard: '1/2', enqueue: false }),
    { sha: A, shard: '1/2', state: 'running', since: 'T0' },
    'never in no state',
  );
  assert.deepEqual(recoverInterrupted(state), { sha: A, shard: '1/2' });
  assert.deepEqual(takeNext(state), { sha: A, shard: '1/2' });
  const result = { sha: A, shard: '1/2', state: 'done', ok: true };
  const blocked = join(p.results, `${A}.1-2.json.tmp`);
  mkdirSync(blocked);
  assert.throws(() => finishUnit({ sha: A, shard: '1/2' }, result, state));
  assert.equal(answer(A, { state, shard: '1/2', enqueue: false }).state, 'running');
  assert.deepEqual(recoverInterrupted(state), { sha: A, shard: '1/2' });
  rmSync(blocked, { recursive: true });
  assert.deepEqual(takeNext(state), { sha: A, shard: '1/2' });
  finishUnit({ sha: A, shard: '1/2' }, result, state);
  assert.deepEqual(answer(A, { state, shard: '1/2' }), result);
  assert.equal(journeysActive(state), false);
});

test('the containment tests pass only when every one of them ran and none failed', () => {
  const report = (over: Record<string, number> = {}) =>
    Object.entries({ tests: 4, pass: 4, fail: 0, cancelled: 0, skipped: 0, ...over })
      .map(([kind, n]) => `ℹ ${kind} ${n}`)
      .join('\n');
  assert.equal(containmentFailure(report(), 0), null);
  for (const [output, code] of [
    [report(), 1],
    [report({ fail: 1, pass: 3 }), 0],
    [report({ cancelled: 1, pass: 3 }), 0],
    [report({ skipped: 4, pass: 0 }), 0],
    [report({ skipped: 1, pass: 3 }), 0],
    [report({ pass: 0 }), 0],
    ['', 0],
  ] as const)
    assert.match(containmentFailure(output, code) ?? '', /^containment tests/, `${code} ${output}`);
});

test('only a phone journey that ran and passed is phone proof, a retry pass included (D-1194)', (t) => {
  const dir = scratch(t);
  const ran = (project: string, outcome: string, ...statuses: string[]): ReportedTest => ({
    outcome: () => outcome,
    results: statuses.map((status) => ({ status })),
    parent: { project: () => ({ name: project }) },
  });
  const report = (tests: ReportedTest[]) => {
    const reporter = new PhoneProof();
    reporter.onBegin({}, { allTests: () => tests });
    reporter.onEnd();
  };
  const before = process.env[PHONE_PROOF_ENV];
  process.env[PHONE_PROOF_ENV] = dir;
  t.after(() => {
    if (before === undefined) delete process.env[PHONE_PROOF_ENV];
    else process.env[PHONE_PROOF_ENV] = before;
  });
  report([ran('desktop-dark', 'expected', 'passed')]);
  report([
    ran('phone-dark', 'skipped', 'skipped'),
    ran('phone-dark', 'skipped'),
    ran('phone-dark', 'expected', 'failed'),
    ran('phone-dark', 'unexpected', 'failed', 'failed'),
    ran('phone-dark', 'unexpected', 'passed'),
  ]);
  assert.equal(readPhonePassed(dir), 0);
  report([
    ran('phone-dark', 'expected', 'passed'),
    ran('phone-light', 'flaky', 'failed', 'passed'),
  ]);
  assert.equal(readPhonePassed(dir), 2);
});

test('an unsharded run with no phone proof fails on the runner, and a shard leaves that to the pipeline (D-1194)', () => {
  const passed = parseJourneys('  12 passed (1.0m)\n', 0);
  const unproven = withPhoneProof(passed, 0, null);
  assert.deepEqual(
    [unproven.ok, unproven.failing],
    [false, ['no phone journey passed in this full run']],
  );
  assert.equal(withPhoneProof(passed, 1, null).ok, true);
  assert.equal(withPhoneProof(passed, 0, '1/2').ok, true);
  assert.equal(withPhoneProof(parseJourneys('  12 passed (1.0m)\n', 1), 1, null).ok, false);
});
