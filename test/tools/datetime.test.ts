import assert from 'node:assert/strict';
import test from 'node:test';
import { datetimeTool } from '../../server/tools/datetime.ts';

const NOW = Date.UTC(2026, 10, 6, 9, 0, 0);

test('datetimeTool converts offset-less ISO date-times without Temporal', () => {
  const cases: Array<{
    time: string;
    from: string;
    to: string;
    expectedIso: string;
  }> = [
    {
      time: '2026-11-10T10:00:00',
      from: 'UTC',
      to: 'UTC',
      expectedIso: '2026-11-10T10:00:00.000Z',
    },
    {
      time: '2026-07-15T14:30',
      from: 'Europe/London',
      to: 'America/New_York',
      expectedIso: '2026-07-15T13:30:00.000Z',
    },
    {
      time: '2026-01-15T09:15:45.25',
      from: 'America/New_York',
      to: 'Asia/Tokyo',
      expectedIso: '2026-01-15T14:15:45.250Z',
    },
    {
      time: '2026-10-25T01:30:00',
      from: 'Europe/London',
      to: 'UTC',
      expectedIso: '2026-10-25T00:30:00.000Z',
    },
    {
      time: '2026-03-29T01:30:00',
      from: 'Europe/London',
      to: 'UTC',
      expectedIso: '2026-03-29T01:30:00.000Z',
    },
    {
      time: '2026-03-08T02:30:00',
      from: 'America/New_York',
      to: 'UTC',
      expectedIso: '2026-03-08T07:30:00.000Z',
    },
    {
      time: '2026-11-06T09:00+02:00',
      from: 'Africa/Johannesburg',
      to: 'UTC',
      expectedIso: '2026-11-06T07:00:00.000Z',
    },
  ];

  for (const entry of cases) {
    const fallback = datetimeTool(
      { convert: { time: entry.time, from: entry.from, to: entry.to } },
      { now: NOW, timezone: 'UTC', temporal: null },
    );
    assert.equal(fallback.from?.iso, entry.expectedIso, entry.time);
    assert.equal(fallback.to?.iso, entry.expectedIso, entry.time);
    if ((globalThis as { Temporal?: unknown }).Temporal) {
      const native = datetimeTool(
        { convert: { time: entry.time, from: entry.from, to: entry.to } },
        { now: NOW, timezone: 'UTC' },
      );
      assert.deepEqual(fallback, native, entry.time);
    }
  }
});

test('datetimeTool rejects invalid calendar dates and malformed ISO strings without Temporal', () => {
  for (const bad of [
    '2026-02-30T10:00:00',
    'not-a-date',
    '2026-13-01T00:00:00',
    '2026-11-10T25:00',
  ])
    assert.throws(
      () =>
        datetimeTool(
          { convert: { time: bad, from: 'UTC', to: 'UTC' } },
          { now: NOW, timezone: 'UTC', temporal: null },
        ),
      /Couldn’t read/,
      bad,
    );
});
