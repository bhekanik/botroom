const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(zone: string | null | undefined): zone is string {
  if (!zone || typeof zone !== 'string') return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimeZone(zone: string | null | undefined): string {
  return isValidTimeZone(zone) ? zone : 'UTC';
}

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function localParts(
  ms: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = partsFormatter(resolveTimeZone(timeZone)).formatToParts(new Date(ms));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: (map.hour ?? 0) % 24,
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

export function localDateForMs(ms: number, timeZone: string): string {
  const p = localParts(ms, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function localMinutesOfDay(ms: number, timeZone: string): number {
  const p = localParts(ms, timeZone);
  return p.hour * 60 + p.minute + p.second / 60;
}

export function parseLocalDate(date: string): { year: number; month: number; day: number } {
  if (!DATE_RE.test(date)) throw new Error(`Invalid local date: ${date}`);
  const [y, m, d] = date.split('-').map(Number);
  return { year: y!, month: m!, day: d! };
}

export function shiftLocalDate(date: string, deltaDays: number): string {
  const { year, month, day } = parseLocalDate(date);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function listLocalDates(startDate: string, endDate: string): string[] {
  if (startDate > endDate) return [];
  const out: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && out.length < 400) {
    out.push(cursor);
    cursor = shiftLocalDate(cursor, 1);
  }
  return out;
}

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = localParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

export function localWallClockToMs(
  date: string,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const tz = resolveTimeZone(timeZone);
  const { year, month, day } = parseLocalDate(date);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  const firstOffset = zoneOffsetMs(targetUtc, tz);
  let guess = targetUtc - firstOffset;
  const secondOffset = zoneOffsetMs(guess, tz);
  if (secondOffset !== firstOffset) {
    guess = targetUtc - secondOffset;
  }
  return guess;
}

export function dayBoundsMs(date: string, timeZone: string): { startMs: number; endMs: number } {
  const tz = resolveTimeZone(timeZone);
  const startMs = localWallClockToMs(date, 0, 0, tz);
  const endMs = localWallClockToMs(shiftLocalDate(date, 1), 0, 0, tz);
  return { startMs, endMs };
}

export function sleepWindowBoundsMs(
  wakeDate: string,
  timeZone: string,
): { startMs: number; endMs: number } {
  const tz = resolveTimeZone(timeZone);
  const prevDate = shiftLocalDate(wakeDate, -1);
  return {
    startMs: localWallClockToMs(prevDate, 18, 0, tz),
    endMs: localWallClockToMs(wakeDate, 18, 0, tz),
  };
}
