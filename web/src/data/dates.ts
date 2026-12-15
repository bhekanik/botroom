export type DateInfo = {
  key: string;
  label: string;
  full: string;
  time: string;
  iso: string;
  zone: string;
};

const PATTERNS = {
  key: ['en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }],
  parts: ['en', { year: 'numeric', month: 'numeric', day: 'numeric' }],
  day: [undefined, { year: 'numeric', month: 'short', day: 'numeric' }],
  full: [undefined, { dateStyle: 'full', timeStyle: 'long' }],
  time: [undefined, { hour: '2-digit', minute: '2-digit' }],
  weekday: [undefined, { weekday: 'short' }],
  monthDay: [undefined, { month: 'short', day: 'numeric' }],
  monthDayYear: [undefined, { month: 'short', day: 'numeric', year: '2-digit' }],
  deadline: [undefined, { weekday: 'short', month: 'short', day: 'numeric' }],
} as const satisfies Record<string, readonly [string | undefined, Intl.DateTimeFormatOptions]>;
type Pattern = keyof typeof PATTERNS;

const zoneFormats = new Map<string, Map<Pattern, Intl.DateTimeFormat>>();
function formatter(timeZone: string, pattern: Pattern): Intl.DateTimeFormat {
  let formats = zoneFormats.get(timeZone);
  if (!formats) {
    formats = new Map();
    zoneFormats.set(timeZone, formats);
  }
  let found = formats.get(pattern);
  if (!found) {
    const [locale, options] = PATTERNS[pattern];
    found = new Intl.DateTimeFormat(locale, { timeZone, ...options });
    formats.set(pattern, found);
  }
  return found;
}
let relativeFormat: Intl.RelativeTimeFormat | undefined;
const zones = new Map<string, string>();

function validZone(zone: string | null | undefined): string {
  if (!zone) return 'UTC';
  let valid = zones.get(zone);
  if (valid === undefined) {
    try {
      formatter(zone, 'key');
      valid = zone;
    } catch {
      valid = 'UTC';
    }
    zones.set(zone, valid);
  }
  return valid;
}

function warmDates() {
  formatter('UTC', 'full').format(0);
}
if (typeof window !== 'undefined') {
  if (typeof window.requestIdleCallback === 'function')
    window.requestIdleCallback(warmDates, { timeout: 2000 });
  else window.setTimeout(warmDates, 0);
}

function dayKey(value: number, timeZone: string): string {
  return formatter(timeZone, 'key').format(value);
}

function relative(days: number): string {
  const label = (relativeFormat ??= new Intl.RelativeTimeFormat(undefined, {
    numeric: 'auto',
  })).format(days, 'day');
  return label[0]!.toLocaleUpperCase() + label.slice(1);
}

function yesterdayKey(now: number, timeZone: string): string {
  const parts = formatter(timeZone, 'parts').formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const yesterday = Date.UTC(part('year'), part('month') - 1, part('day') - 1, 12);
  return dayKey(yesterday, 'UTC');
}

export function dateInfo(
  timestamp: number | null | undefined,
  zone: string | null | undefined,
  now = Date.now(),
): DateInfo | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || Math.abs(timestamp) > 8.64e15)
    return null;
  const timeZone = validZone(zone);
  const k = dayKey(timestamp, timeZone);
  return {
    key: k,
    label:
      k === dayKey(now, timeZone)
        ? relative(0)
        : k === yesterdayKey(now, timeZone)
          ? relative(-1)
          : formatter(timeZone, 'day').format(timestamp),
    full: formatter(timeZone, 'full').format(timestamp),
    time: formatter(timeZone, 'time').format(timestamp),
    iso: new Date(timestamp).toISOString(),
    zone: zone || 'UTC · workspace timezone not saved',
  };
}

export function age(timestamp: number | null | undefined, now = Date.now()): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '';
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

export function shortTime(
  timestamp: number | null | undefined,
  zone: string | null | undefined,
): string {
  return dateInfo(timestamp, zone)?.time ?? '';
}

export function deadlineWords(
  timestamp: number | null | undefined,
  zone: string | null | undefined,
  now = Date.now(),
): string | null {
  const info = dateInfo(timestamp, zone, now);
  if (!info) return null;
  const timeZone = validZone(zone);
  if (info.key === dayKey(now, timeZone)) return info.time;
  return `${formatter(timeZone, 'deadline').format(new Date(info.iso))}, ${info.time}`;
}

export function rosterMessageTime(
  timestamp: number | null | undefined,
  zone: string | null | undefined,
  now = Date.now(),
): DateInfo | null {
  const info = dateInfo(timestamp, zone, now);
  if (!info) return null;
  const timeZone = validZone(zone);
  const todayKey = dayKey(now, timeZone);
  const days = (Date.parse(todayKey) - Date.parse(info.key)) / 86_400_000;
  const date = new Date(info.iso);
  const label =
    days === 0
      ? info.time
      : days === 1
        ? info.label
        : days > 1 && days < 7
          ? formatter(timeZone, 'weekday').format(date)
          : formatter(
              timeZone,
              info.key.slice(0, 4) !== todayKey.slice(0, 4) ? 'monthDayYear' : 'monthDay',
            ).format(date);
  return { ...info, label };
}
