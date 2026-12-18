import type { ReadOperation } from './connector-types.ts';

export type GoogleReadName = 'calendar_read' | 'drive_search' | 'sheet_read' | 'doc_read';
export type GoogleRead = {
  name: GoogleReadName;
  computer: ReadOperation | null;
  app: string;
  appName: string;
  toApp: (
    args: Record<string, unknown>,
    when: Clock,
  ) => Record<string, unknown> | { problem: string };
};
export type Clock = { now: number; zone: string };

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_MS = 86_400_000;

function wallAt(ms: number, zone: string) {
  const parts: Record<string, number> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(ms))
    if (type !== 'literal') parts[type] = Number(value);
  const p = parts as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    offset:
      (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
        Math.floor(ms / 1000) * 1000) /
      60_000,
  };
}
const rfc3339 = (ms: number, offset: number) => {
  const local = new Date(ms + offset * 60_000).toISOString().slice(0, 19),
    sign = offset < 0 ? '-' : '+',
    abs = Math.abs(offset);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
};
function dayStart(y: number, m: number, d: number, zone: string) {
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - wallAt(guess, zone).offset * 60_000;
  return guess - wallAt(first, zone).offset * 60_000;
}

export function calendarTime(value: unknown, edge: 'from' | 'to', { now, zone }: Clock): unknown {
  if (typeof value !== 'string') return value;
  const word = value.trim().toLowerCase();
  const today = wallAt(now, zone);
  if (word === 'now') return rfc3339(now, today.offset);
  let days: number | undefined,
    y = today.year,
    m = today.month,
    d = today.day;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
    days = 0;
  } else if (word === 'today') days = 0;
  else if (word === 'tomorrow') days = 1;
  else if (word === 'yesterday') days = -1;
  else if (WEEKDAYS.includes(word))
    days = (WEEKDAYS.indexOf(word) - new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 7) % 7;
  if (days === undefined) return value;
  const day = new Date(Date.UTC(y, m - 1, d) + (days + (edge === 'to' ? 1 : 0)) * DAY_MS);
  const start = dayStart(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), zone);
  return rfc3339(start, wallAt(start, zone).offset);
}

const withAccount = (args: Record<string, unknown>, fields: Record<string, unknown>) =>
  args.account === undefined ? fields : { ...fields, account: args.account };
const idFrom = (kind: 'spreadsheets' | 'document', value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return (
    new RegExp(`^https://docs\\.google\\.com/${kind}/d/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)`).exec(
      text,
    )?.[1] ?? text
  );
};

export const GOOGLE_READS: Readonly<Record<GoogleReadName, GoogleRead>> = Object.freeze({
  calendar_read: {
    name: 'calendar_read',
    computer: 'calendar_read',
    app: 'google_calendar_events',
    appName: 'Google Calendar',
    toApp: (args, when) =>
      withAccount(args, {
        ...(typeof args.calendar === 'string' && args.calendar.trim()
          ? { calendarId: args.calendar.trim() }
          : {}),
        from: calendarTime(args.from, 'from', when),
        to: calendarTime(args.to, 'to', when),
      }),
  },
  drive_search: {
    name: 'drive_search',
    computer: 'drive_search',
    app: 'google_drive_search',
    appName: 'Google Drive',
    toApp: (args) => withAccount(args, { query: args.query }),
  },
  sheet_read: {
    name: 'sheet_read',
    computer: 'sheet_read',
    app: 'google_sheets_read',
    appName: 'Google Sheets',
    toApp: (args) =>
      withAccount(args, {
        spreadsheetId: idFrom('spreadsheets', args.spreadsheet),
        range: args.range,
      }),
  },
  doc_read: {
    name: 'doc_read',
    computer: null,
    app: 'google_docs_read',
    appName: 'Google Docs',
    toApp: (args) => withAccount(args, { documentId: idFrom('document', args.document) }),
  },
});

export const connectAppWay = (appName: string) => ({
  where: 'Settings → Tools → App connections',
  steps: `Or, without a computer: open Settings → Tools → App connections, select Connect Google, choose ${appName}, and approve access in Google.`,
});

const UNAVAILABLE_STATUSES = new Set([
  'needs_reconnect',
  'permission_missing',
  'usage_cap',
  'not_connected',
  'account_not_found',
]);
const UNAVAILABLE_CODES = new Set(['provider_unavailable', 'rate_limited', 'permission_missing']);

export const isGoogleReadUnavailable = (result: { status?: unknown; code?: unknown }): boolean =>
  (typeof result.status === 'string' && UNAVAILABLE_STATUSES.has(result.status)) ||
  (typeof result.code === 'string' && UNAVAILABLE_CODES.has(result.code));
