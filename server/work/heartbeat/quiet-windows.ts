import { checkZone } from '../schedules/schedule-spec.ts';
import type { Timestamp } from '../units.ts';

export type DailyQuietWindow = {
  kind: 'daily';
  start: string;
  end: string;
  label?: string;
};

export type WeeklyQuietWindow = {
  kind: 'weekly';
  startDay: number;
  start: string;
  endDay: number;
  end: string;
  label?: string;
};

export type QuietWindow = DailyQuietWindow | WeeklyQuietWindow;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const END_TIME_RE = /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const MAX_WINDOWS = 16;
const MINUTE_MS = 60_000;
const WEEK_MINUTES = 7 * 24 * 60;
const DAY_MINUTES = 24 * 60;

const formatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(zone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, fmt);
  }
  return fmt;
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = Object.freeze({
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
});

function parseMinutes(value: string, allowEndOfDay = false): number {
  if (allowEndOfDay && value === '24:00') return DAY_MINUTES;
  const [h, m] = value.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

function localClock(at: Timestamp, zone: string): { day: number; minute: number } {
  const parts = zoneFormatter(zone).formatToParts(new Date(at));
  let weekday = 'Sun';
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return { day: WEEKDAY_INDEX[weekday] ?? 0, minute: hour * 60 + minute };
}

function localDay(at: Timestamp, zone: string): string {
  return new Date(at).toLocaleDateString('en-CA', { timeZone: zone });
}

function checkTime(value: unknown, label: string, allow24 = false): string {
  const re = allow24 ? END_TIME_RE : TIME_RE;
  if (typeof value !== 'string' || !re.test(value)) throw new Error(`Choose ${label} as HH:MM.`);
  return value;
}

function checkDay(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 6)
    throw new Error(`Choose ${label} as a day of the week (0 = Sunday to 6 = Saturday).`);
  return value;
}

function checkLabel(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('Quiet window label must be text.');
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 80) throw new Error('Quiet window label is at most 80 characters.');
  return trimmed;
}

export function normalizeQuietWindows(input: unknown): QuietWindow[] {
  if (input === null || input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('Quiet windows must be a list.');
  if (input.length > MAX_WINDOWS)
    throw new Error(`At most ${MAX_WINDOWS} quiet windows are allowed.`);
  return input.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Each quiet window must be an object.');
    const row = entry as Record<string, unknown>;
    const kind = row.kind;
    const label = checkLabel(row.label);
    if (kind === 'daily') {
      const start = checkTime(row.start, 'start');
      const end = checkTime(row.end, 'end', true);
      if (parseMinutes(start) === parseMinutes(end, true))
        throw new Error('Quiet window start and end cannot be the same time.');
      return label ? { kind: 'daily', start, end, label } : { kind: 'daily', start, end };
    }
    if (kind === 'weekly') {
      const startDay = checkDay(row.startDay, 'startDay');
      const start = checkTime(row.start, 'start');
      const endDay = checkDay(row.endDay, 'endDay');
      const end = checkTime(row.end, 'end', true);
      const startMin = startDay * DAY_MINUTES + parseMinutes(start);
      const endMin = endDay * DAY_MINUTES + parseMinutes(end, true);
      if (startMin === endMin)
        throw new Error('Weekly quiet window start and end cannot be identical.');
      return label
        ? { kind: 'weekly', startDay, start, endDay, end, label }
        : { kind: 'weekly', startDay, start, endDay, end };
    }
    throw new Error('Quiet window kind must be "daily" or "weekly".');
  });
}

export function normalizeOwnerWindowChange(windows: unknown, expected: unknown) {
  if (!Array.isArray(windows) || (expected !== undefined && !Array.isArray(expected))) {
    throw new Error('Quiet windows must be a list.');
  }
  return {
    ownerWindows: normalizeQuietWindows(windows),
    expectedJson: expected === undefined ? null : JSON.stringify(normalizeQuietWindows(expected)),
  };
}

export function parseStoredQuietWindows(raw: string | null | undefined): QuietWindow[] {
  if (!raw) return [];
  try {
    return normalizeQuietWindows(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function inQuietWindow(window: QuietWindow, day: number, minute: number): boolean {
  if (window.kind === 'daily') {
    const start = parseMinutes(window.start);
    const end = parseMinutes(window.end, true);
    if (start < end) return minute >= start && minute < end;
    return minute >= start || minute < end;
  }
  const pos = day * DAY_MINUTES + minute;
  const start = window.startDay * DAY_MINUTES + parseMinutes(window.start);
  const end = window.endDay * DAY_MINUTES + parseMinutes(window.end, true);
  if (start < end) return pos >= start && pos < end;
  return pos >= start || pos < end;
}

export function isInQuietWindows(
  at: Timestamp,
  windows: readonly QuietWindow[],
  timezone: string | null | undefined,
): boolean {
  if (!windows.length) return false;
  const zone = safeZone(timezone);
  const { day, minute } = localClock(at, zone);
  return windows.some((window) => inQuietWindow(window, day, minute));
}

export function nextAllowedAt(
  at: Timestamp,
  workspaceWindows: readonly QuietWindow[],
  botWindows: readonly QuietWindow[],
  timezone: string | null | undefined,
): Timestamp | null {
  const combined = [...workspaceWindows, ...botWindows];
  if (!combined.length) return at;
  const zone = safeZone(timezone);
  const aligned = Math.ceil(at / MINUTE_MS) * MINUTE_MS;
  if (!isInQuietWindows(at, combined, zone)) return at;
  for (let offset = 0; offset <= WEEK_MINUTES; offset++) {
    const candidate = aligned + offset * MINUTE_MS;
    if (!isInQuietWindows(candidate, combined, zone)) return candidate;
  }
  return null;
}

export function normalizeClockTime(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return checkTime(value, 'morningTime');
}

export function nextMorningAt(
  after: Timestamp,
  morningTime: string,
  timezone: string | null | undefined,
): Timestamp {
  const zone = safeZone(timezone);
  const targetMinute = parseMinutes(morningTime);
  const aligned = Math.floor(after / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  for (let offset = 0; offset <= 48 * 60; offset++) {
    const candidate = aligned + offset * MINUTE_MS;
    const { minute } = localClock(candidate, zone);
    if (minute === targetMinute) return candidate;
  }
  return after + 24 * 60 * MINUTE_MS;
}

export function isMorningAt(
  at: Timestamp,
  morningTime: string,
  timezone: string | null | undefined,
): boolean {
  return localClock(at, safeZone(timezone)).minute === parseMinutes(morningTime);
}

export function sameDayMorningAt(
  held: Timestamp,
  morningTime: string,
  from: string | null | undefined,
  to: string | null | undefined,
): Timestamp {
  const day = localDay(held, safeZone(from));
  let morning = nextMorningAt(held - 27 * 60 * MINUTE_MS, morningTime, to);
  while (localDay(morning, safeZone(to)) < day) morning = nextMorningAt(morning, morningTime, to);
  return morning;
}

export function localPlanDay(at: Timestamp, timezone: string | null | undefined): string {
  return localDay(at, safeZone(timezone));
}

export function nextDayMorningAt(
  after: Timestamp,
  morningTime: string,
  timezone: string | null | undefined,
): Timestamp {
  const zone = safeZone(timezone);
  const today = localDay(after, zone);
  let candidate = nextMorningAt(after, morningTime, zone);
  while (localDay(candidate, zone) <= today) {
    candidate = nextMorningAt(candidate + MINUTE_MS, morningTime, zone);
  }
  return candidate;
}

export function hasPassedMorningToday(
  now: Timestamp,
  lastBeatAt: Timestamp | null,
  morningTime: string | null,
  timezone: string | null | undefined,
): boolean {
  if (!morningTime) return false;
  const zone = safeZone(timezone);
  const targetMinute = parseMinutes(morningTime);
  const current = localClock(now, zone);
  if (current.minute < targetMinute) return false;
  const startOfTodayMorning = now - (current.minute - targetMinute) * MINUTE_MS;
  return lastBeatAt === null || lastBeatAt < startOfTodayMorning;
}

function safeZone(timezone: string | null | undefined): string {
  if (!timezone) return 'UTC';
  try {
    return checkZone(timezone);
  } catch {
    return 'UTC';
  }
}
