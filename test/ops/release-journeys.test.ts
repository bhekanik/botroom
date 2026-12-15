import assert from 'node:assert/strict';
import test from 'node:test';
import { MOVE_AFTER_MS, judge, startPlan } from '../../ops/release/journeys.ts';
import type { GateAnswer, JourneysPlan } from '../../ops/release/journeys.ts';

const WORKBOX = 'ci@workbox',
  MACBOOK = 'bhekanik@macbook',
  STUDIOMAC = 'claire@studiomac';
const T0 = '2026-11-12T15:00:00.000Z';
const done = (shard: string, extra: Partial<GateAnswer> = {}) => ({
  sha: 'x',
  shard,
  state: 'done',
  ok: true,
  passed: 10,
  failed: 0,
  flaky: 0,
  skipped: 1,
  phonePassed: 2,
  seconds: 120,
  ...extra,
});
const answersOf = (entries: Record<string, GateAnswer>) => new Map(Object.entries(entries));

test('the journeys pass when every shard passed, with the totals added up and the slowest shard as the time', () => {
  const plan = startPlan([WORKBOX, MACBOOK, STUDIOMAC]);
  const look = judge(plan, {
    answers: answersOf({
      '1/3': done('1/3'),
      '2/3': done('2/3', { seconds: 300 }),
      '3/3': done('3/3', { passed: 5 }),
    }),
    reachable: [WORKBOX, MACBOOK, STUDIOMAC],
    now: T0,
  });
  assert.equal(look.verdict, 'pass');
  assert.deepEqual(
    { ...look.totals, machines: look.totals.machines.length },
    { passed: 25, failed: 0, flaky: 0, skipped: 3, phonePassed: 6, seconds: 300, machines: 3 },
  );
  assert.deepEqual(look.moves, []);
});

test('one failed shard fails the journeys at once, even while the others still run', () => {
  const plan = startPlan([WORKBOX, MACBOOK, STUDIOMAC]);
  const look = judge(plan, {
    answers: answersOf({
      '1/3': { state: 'running' },
      '2/3': done('2/3', {
        ok: false,
        failed: 1,
        failing: ['[desktop-dark] › e2e/a.spec.ts:1:1 › a'],
      }),
      '3/3': { state: 'queued' },
    }),
    reachable: [WORKBOX, MACBOOK, STUDIOMAC],
    now: T0,
  });
  assert.equal(look.verdict, 'fail');
  assert.match(look.failing[0]!, /a\.spec\.ts/);
});

test('shards that ran no journey at all fail closed', () => {
  const plan = startPlan([WORKBOX, MACBOOK]);
  const look = judge(plan, {
    answers: answersOf({ '1/2': done('1/2', { passed: 0 }), '2/2': done('2/2', { passed: 0 }) }),
    reachable: [WORKBOX, MACBOOK],
    now: T0,
  });
  assert.equal(look.verdict, 'fail');
});

test('the full run needs one passed phone journey, which any one shard can supply (D-1194)', () => {
  const look = (first: Partial<GateAnswer>, second: Partial<GateAnswer>) =>
    judge(startPlan([WORKBOX, MACBOOK]), {
      answers: answersOf({ '1/2': done('1/2', first), '2/2': done('2/2', second) }),
      reachable: [WORKBOX, MACBOOK],
      now: T0,
    });
  assert.equal(look({ phonePassed: 0 }, { phonePassed: 1 }).verdict, 'pass');
  assert.equal(look({ phonePassed: undefined }, { phonePassed: 1 }).verdict, 'pass');
  const none = look({ phonePassed: 0 }, { phonePassed: 0 });
  assert.deepEqual(
    [none.verdict, none.failing],
    ['fail', ['no phone journey passed in any shard']],
  );
  const old = look({ phonePassed: 0 }, { phonePassed: undefined });
  assert.equal(old.verdict, 'fail');
  assert.match(old.failing[0]!, /runner on bhekanik@macbook reported no phone count/);
});

test('a shard whose machine never took it moves at once to the answering machine with the least to do', () => {
  const plan = startPlan([WORKBOX, MACBOOK, STUDIOMAC]);
  const look = judge(plan, {
    answers: answersOf({
      '1/3': { state: 'queued' },
      '2/3': done('2/3'),
      '3/3': { state: 'unreachable' },
    }),
    reachable: [WORKBOX, MACBOOK],
    now: T0,
  });
  assert.deepEqual(
    look.moves,
    [{ shard: '3/3', from: STUDIOMAC, to: MACBOOK }],
    'MacBook has finished its own shard, Workbox still has one',
  );
  assert.equal(look.verdict, 'wait');
  assert.equal(look.plan.shards[2]!.target, MACBOOK);
  assert.equal(look.plan.shards[2]!.taken, false);
});

test('a taken shard waits out the grace period of a silent machine, moves at once from a busy one, and never loses a result it gave', () => {
  const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
  const look = (plan: JourneysPlan, answers: Record<string, GateAnswer>, ms: number) =>
    judge(plan, {
      answers: answersOf(answers),
      reachable: [WORKBOX, MACBOOK, STUDIOMAC],
      now: at(ms),
    });
  const lost = { state: 'unreachable' };
  const taken = look(
    startPlan([WORKBOX, MACBOOK, STUDIOMAC]),
    { '1/3': done('1/3'), '2/3': { state: 'running' }, '3/3': { state: 'running' } },
    0,
  );
  const silent = look(taken.plan, { '1/3': lost, '2/3': lost, '3/3': { state: 'busy' } }, 1);
  assert.deepEqual(silent.moves, [{ shard: '3/3', from: STUDIOMAC, to: WORKBOX }]);
  const queued = { '3/3': { state: 'queued' } };
  const back = look(silent.plan, { '2/3': { state: 'running' }, ...queued }, MOVE_AFTER_MS);
  const again = look(back.plan, { '2/3': lost, ...queued }, MOVE_AFTER_MS + 2);
  assert.deepEqual(again.moves, [], 'an answer restarts the grace period');
  const still = look(again.plan, { '2/3': lost, ...queued }, 2 * MOVE_AFTER_MS + 1);
  assert.deepEqual(still.moves, []);
  const gone = look(still.plan, { '2/3': lost, ...queued }, 2 * MOVE_AFTER_MS + 2);
  assert.deepEqual(gone.moves, [{ shard: '2/3', from: MACBOOK, to: STUDIOMAC }]);
  const end = look(gone.plan, { '2/3': done('2/3'), '3/3': done('3/3') }, 3 * MOVE_AFTER_MS);
  assert.deepEqual([end.verdict, end.totals.passed], ['pass', 30]);
});
