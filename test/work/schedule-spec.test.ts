import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextOccurrence } from '../../server/work/schedules/automation.ts';
import {
  describeSpec,
  keepScript,
  normalizeSpec,
} from '../../server/work/schedules/schedule-spec.ts';

const iso = (ms: number) => new Date(ms).toISOString();
const next = (spec: unknown, at: string) =>
  iso(nextOccurrence(normalizeSpec(spec), Date.parse(at))!);
const runs = (spec: unknown, at: string, n: number) => {
  const out: string[] = [];
  let after = Date.parse(at);
  for (let i = 0; i < n; i++) {
    after = nextOccurrence(normalizeSpec(spec), after)!;
    out.push(iso(after));
  }
  return out;
};
const LONDON = 'Europe/London',
  NEW_YORK = 'America/New_York';

test('weekly runs on the chosen days at the local time, across both DST changes', () => {
  const weekdays = { type: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00', timezone: LONDON };
  assert.deepEqual(runs(weekdays, '2026-11-06T10:00:00Z', 2), [
    '2026-11-09T09:00:00.000Z',
    '2026-11-10T09:00:00.000Z',
  ]);
  assert.deepEqual(runs(weekdays, '2026-03-27T08:00:00Z', 2), [
    '2026-03-27T09:00:00.000Z',
    '2026-03-30T08:00:00.000Z',
  ]);
  assert.equal(
    next({ type: 'weekly', days: [0], time: '01:30', timezone: LONDON }, '2026-03-28T12:00:00Z'),
    '2026-03-29T01:00:00.000Z',
  );
  const twice = { type: 'weekly', days: [0], time: '01:30', timezone: LONDON };
  assert.deepEqual(runs(twice, '2026-10-24T12:00:00Z', 2), [
    '2026-10-25T00:30:00.000Z',
    '2026-11-01T01:30:00.000Z',
  ]);
  assert.equal(
    next({ type: 'weekly', days: [0], time: '02:30', timezone: NEW_YORK }, '2026-03-07T12:00:00Z'),
    '2026-03-08T07:00:00.000Z',
  );
});

test('monthly handles month-end, the last day of February and a leap year', () => {
  const the31st = { type: 'monthly', day: 31, time: '09:00', timezone: LONDON };
  assert.deepEqual(runs(the31st, '2027-01-31T10:00:00Z', 3), [
    '2027-02-28T09:00:00.000Z',
    '2027-03-31T08:00:00.000Z',
    '2027-04-30T08:00:00.000Z',
  ]);
  const last = { type: 'monthly', day: 'last', time: '09:00', timezone: LONDON };
  assert.equal(
    next(last, '2028-02-01T00:00:00Z'),
    '2028-02-29T09:00:00.000Z',
    '2028 is a leap year',
  );
  assert.equal(next(last, '2027-02-01T00:00:00Z'), '2027-02-28T09:00:00.000Z');
  assert.deepEqual(
    runs({ type: 'monthly', day: 29, time: '23:30', timezone: LONDON }, '2027-02-27T00:00:00Z', 2),
    ['2027-02-28T23:30:00.000Z', '2027-03-29T22:30:00.000Z'],
  );
});

test('an interval with an active window runs from start to end inclusive, only on chosen days', () => {
  const watch = {
    type: 'interval',
    minutes: 120,
    days: [1, 2, 3, 4, 5],
    start: '08:00',
    end: '22:00',
    timezone: LONDON,
  };
  assert.deepEqual(runs(watch, '2026-11-06T21:30:00Z', 3), [
    '2026-11-06T22:00:00.000Z',
    '2026-11-09T08:00:00.000Z',
    '2026-11-09T10:00:00.000Z',
  ]);
  assert.equal(
    runs(watch, '2026-11-09T07:00:00Z', 9).filter((at) => at.startsWith('2026-11-09')).length,
    8,
  );
});

test('a window that crosses midnight belongs to the day it starts and runs into the next morning', () => {
  const night = {
    type: 'interval',
    minutes: 60,
    days: [5],
    start: '22:00',
    end: '02:00',
    timezone: LONDON,
  };
  assert.deepEqual(runs(night, '2026-11-06T12:00:00Z', 6), [
    '2026-11-06T22:00:00.000Z',
    '2026-11-06T23:00:00.000Z',
    '2026-11-07T00:00:00.000Z',
    '2026-11-07T01:00:00.000Z',
    '2026-11-07T02:00:00.000Z',
    '2026-11-13T22:00:00.000Z',
  ]);
  assert.equal(next(night, '2026-11-07T00:30:00Z'), '2026-11-07T01:00:00.000Z');
  assert.equal(next(night, '2026-11-07T03:00:00Z'), '2026-11-13T22:00:00.000Z');
});

test('specs are rebuilt from their own known fields: extra keys, prototype names and wrong types are refused', () => {
  assert.deepEqual(
    normalizeSpec({
      type: 'weekly',
      days: [5, 1, 1],
      time: '09:00',
      timezone: LONDON,
      command: 'rm -rf',
      prompt: 'x',
    }),
    { type: 'weekly', days: [1, 5], time: '09:00', timezone: LONDON },
  );
  for (const type of ['constructor', 'WEEKLY', null])
    assert.throws(
      () => normalizeSpec({ type, days: [1], time: '09:00', timezone: LONDON }),
      /Choose once, interval, daily, weekly or monthly/,
    );
  const sneaky = JSON.parse(
    '{"type":"weekly","__proto__":{"days":[1],"time":"09:00"},"timezone":"Europe/London"}',
  );
  assert.throws(() => normalizeSpec(sneaky), /days of the week/);
  assert.throws(
    () =>
      normalizeSpec(
        Object.assign(Object.create({ days: [1], time: '09:00' }), {
          type: 'weekly',
          timezone: LONDON,
        }),
      ),
    /days of the week/,
  );
  for (const days of [[], [7], ['1'], 'weekdays'])
    assert.throws(
      () => normalizeSpec({ type: 'weekly', days, time: '09:00', timezone: LONDON }),
      /days of the week/,
    );
  for (const day of [0, 32, '1'])
    assert.throws(
      () => normalizeSpec({ type: 'monthly', day, time: '09:00', timezone: LONDON }),
      /day of the month/,
    );
  for (const time of ['9:00', '24:00', { valueOf: () => '09:00' }])
    assert.throws(
      () => normalizeSpec({ type: 'weekly', days: [1], time, timezone: LONDON }),
      /HH:MM/,
    );
  for (const timezone of ['constructor', 'Not/A_Zone'])
    assert.throws(
      () => normalizeSpec({ type: 'weekly', days: [1], time: '09:00', timezone }),
      /timezone/,
    );
  assert.throws(
    () =>
      normalizeSpec({
        type: 'interval',
        minutes: 30,
        days: [1],
        start: '08:00',
        end: '08:00',
        timezone: LONDON,
      }),
    /different from its start/,
  );
  assert.throws(
    () =>
      normalizeSpec({
        type: 'interval',
        minutes: 30,
        start: '08:00',
        end: '09:00',
        timezone: LONDON,
      }),
    /days of the week/,
    'a window needs its days',
  );
  assert.equal(
    normalizeSpec({ type: 'monthly', day: 'last', time: '09:00' }, { timezone: NEW_YORK }).timezone,
    NEW_YORK,
  );
  assert.throws(() => normalizeSpec({ type: 'monthly', day: 'last', time: '09:00' }), /timezone/);
});

test('a time-based schedule carries a script, and an edit that does not name it keeps it', () => {
  const daily = { type: 'daily', time: '09:00', timezone: LONDON };
  const script = { name: 'inbox-check', input: { limit: 5 } };
  const saved = normalizeSpec({ ...daily, script });
  assert.deepEqual(saved, { ...daily, script });
  assert.match(describeSpec(saved), /runs script inbox-check first/);

  assert.deepEqual(normalizeSpec(keepScript({ ...daily, time: '10:00' }, saved)), {
    ...daily,
    time: '10:00',
    script,
  });
  assert.deepEqual(normalizeSpec(keepScript({ ...daily, script: null }, saved)), daily);
  assert.deepEqual(normalizeSpec(keepScript({ ...daily, script: { name: 'other' } }, saved)), {
    ...daily,
    script: { name: 'other' },
  });

  assert.throws(() => normalizeSpec({ ...daily, script: 'inbox-check' }), /\{name, input\}/);
  assert.throws(() => normalizeSpec({ ...daily, script: { name: 'Bad Name' } }), /lowercase/);
  assert.throws(() => normalizeSpec({ ...daily, script: { name: 'a', input: [] } }), /an object/);
  assert.throws(
    () => normalizeSpec({ ...daily, script: { name: 'a', input: { x: 'y'.repeat(17_000) } } }),
    /limit/,
  );
});
