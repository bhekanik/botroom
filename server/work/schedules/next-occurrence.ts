import { isExtended, nextExtended } from './schedule-spec.ts';
import type { ScheduleSpec } from './schedule-spec.ts';
import type { Timestamp } from '../units.ts';

export type LocalDay = string;
type WallClock = { day: LocalDay; clock: string; ms: number };
type WallParts = { year: number; month: number; day: number; hour: number; minute: number };

export function nextOccurrence(
  spec: ScheduleSpec,
  after: Timestamp = Date.now(),
  previousDay: LocalDay = '',
): Timestamp | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec))
    throw new Error('Schedule must be an object.');
  if (spec.type === 'once') {
    const due = Date.parse(spec.at);
    if (!Number.isFinite(due)) throw new Error('Enter an ISO timestamp including its timezone.');
    if (!/Z$|[+-]\d{2}:\d{2}$/.test(spec.at)) throw new Error('Include the timestamp timezone.');
    return due > after ? due : null;
  }
  if (
    spec.type === 'weekly' ||
    spec.type === 'monthly' ||
    (spec.type === 'interval' && isExtended(spec))
  )
    return nextExtended(spec, after);
  if (spec.type === 'interval') {
    if (!Number.isSafeInteger(spec.minutes) || spec.minutes < 5 || spec.minutes > 525600)
      throw new Error('Interval must be 5-525600 minutes.');
    return after + spec.minutes * 60_000;
  }
  if (spec.type !== 'daily') throw new Error('Choose once, interval, daily, weekly or monthly.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(spec.time)) throw new Error('Choose a daily HH:MM time.');
  if (typeof spec.timezone !== 'string' || !spec.timezone.trim())
    throw new Error('Choose an IANA timezone for daily tasks.');
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: spec.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const wall: (value: Timestamp) => WallClock = (value) => {
    const p = Object.fromEntries(
      format.formatToParts(value).map((part) => [part.type, part.value]),
    ) as unknown as WallParts;
    return {
      day: `${p.year}-${p.month}-${p.day}`,
      clock: `${p.hour}:${p.minute}`,
      ms: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute),
    };
  };
  const [hour, minute] = spec.time.split(':').map(Number) as [number, number];
  let before = wall(Math.floor(after / 60_000) * 60_000);
  for (
    let value = Math.floor(after / 60_000) * 60_000 + 60_000;
    value <= after + 8 * 86400_000;
    value += 60_000
  ) {
    const now = wall(value);
    if (now.day !== previousDay) {
      if (now.clock === spec.time) return value;
      const [y, m, d] = now.day.split('-').map(Number) as [number, number, number],
        target = Date.UTC(y, m - 1, d, hour, minute);
      if (before.ms < target && target < now.ms) return value;
    }
    before = now;
  }
  throw new Error('Cannot find the next daily occurrence.');
}

export function dayAt(spec: ScheduleSpec, due: Timestamp): LocalDay {
  if (spec.type !== 'daily') return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: spec.timezone as string,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(due)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
