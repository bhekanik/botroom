import type { Month, Timestamp } from './units.ts';

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};
export type MonthDay = {
  key: string;
  dayOfMonth: number;
  monthDays: number;
  from: Timestamp;
  to: Timestamp;
};
export type MonthRange = { month: Month; from: Timestamp; to: Timestamp; days: MonthDay[] };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatters.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, value);
  }
  return value;
}
function parts(at: Timestamp, timeZone: string): WallClock {
  const out: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(at)))
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  return out as WallClock;
}
function offset(at: Timestamp, timeZone: string): number {
  const p = parts(at, timeZone);
  return (
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000
  );
}
export function localMidnight(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Timestamp {
  const wall = Date.UTC(year, month, day);
  const candidates = [
    ...new Set([offset(wall - 86_400_000, timeZone), offset(wall + 86_400_000, timeZone)]),
  ]
    .map((o) => wall - o)
    .sort((a, b) => a - b);
  const exact = candidates.find((at) => at + offset(at, timeZone) === wall);
  if (exact !== undefined) return exact;
  let lo = candidates[0]! - 6 * 3_600_000,
    hi = candidates.at(-1)! + 6 * 3_600_000;
  lo = Math.floor(lo / 60_000) * 60_000;
  hi = Math.ceil(hi / 60_000) * 60_000;
  while (hi - lo > 60_000) {
    const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
    if (mid + offset(mid, timeZone) >= wall) hi = mid;
    else lo = mid;
  }
  return hi;
}
export function zoneOf(timezone: unknown): string {
  if (typeof timezone !== 'string' || !timezone) return 'UTC';
  try {
    formatter(timezone);
    return timezone;
  } catch {
    return 'UTC';
  }
}
const pad = (n: number) => String(n).padStart(2, '0');
export function localDay(at: Timestamp, timeZone: string): string {
  const p = parts(at, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
export function monthOf(at: Timestamp, timeZone: string): Month {
  return localDay(at, timeZone).slice(0, 7);
}
export function shiftMonth(month: Month, by: number): Month {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function validMonth(month: unknown): boolean {
  return (
    typeof month === 'string' &&
    MONTH.test(month) &&
    Number(month.slice(0, 4)) >= 2000 &&
    Number(month.slice(0, 4)) <= 2200
  );
}

export function monthRange(month: Month, timeZone: string): MonthRange {
  if (!validMonth(month)) throw new Error('Choose a month like 2026-11.');
  const [y, m] = month.split('-').map(Number) as [number, number];
  const monthDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days: MonthDay[] = [];
  for (let d = 1; d <= monthDays; d += 1) {
    days.push({
      key: `${month}-${pad(d)}`,
      dayOfMonth: d,
      monthDays,
      from: localMidnight(y, m - 1, d, timeZone),
      to: localMidnight(y, m - 1, d + 1, timeZone),
    });
  }
  return { month, from: days[0]!.from, to: days.at(-1)!.to, days };
}
export function currentMonthStart(now: Timestamp, timezone: unknown): Timestamp {
  const zone = zoneOf(timezone);
  return monthRange(monthOf(now, zone), zone).from;
}
export function todayStart(now: Timestamp, timezone: unknown): Timestamp {
  const zone = zoneOf(timezone),
    [y, m, d] = localDay(now, zone).split('-').map(Number) as [number, number, number];
  return localMidnight(y, m - 1, d, zone);
}
