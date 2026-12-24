import { describeSource, normalizeArrivalSpec } from '../arrivals/arrival-source.ts';
import type { ArrivalWatchSpec } from '../arrivals/arrival-source.ts';
import type { Minutes, Timestamp } from '../units.ts';
import { ROUTINE_SCRIPT_LIMITS, validateRoutineScriptName } from '../../tools/index.ts';

export type { ArrivalWatchSpec };

type ClockTime = string;
type Weekday = number;
export type ScheduleDelivery = 'message' | 'call';
export type ScheduleScript = { name: string; input?: Record<string, unknown> };
type ScheduleOptions = { delivery?: ScheduleDelivery; script?: ScheduleScript };
export type OnceSpec = ScheduleOptions & {
  type: 'once';
  at: string;
  time?: undefined;
  timezone?: undefined;
};
export type PlainIntervalSpec = ScheduleOptions & {
  type: 'interval';
  minutes: Minutes;
  days?: undefined;
  start?: undefined;
  end?: undefined;
  time?: undefined;
  timezone?: undefined;
};
export type WindowedIntervalSpec = ScheduleOptions & {
  type: 'interval';
  minutes: Minutes;
  days: Weekday[];
  start: ClockTime;
  end: ClockTime;
  time?: undefined;
  timezone: string;
};
export type DailySpec = ScheduleOptions & {
  type: 'daily';
  time: ClockTime;
  timezone: string | null;
};
export type WeeklySpec = ScheduleOptions & {
  type: 'weekly';
  days: Weekday[];
  time: ClockTime;
  timezone: string;
};
export type MonthlySpec = ScheduleOptions & {
  type: 'monthly';
  day: number | 'last';
  time: ClockTime;
  timezone: string;
};
export type ExtendedSpec = WeeklySpec | MonthlySpec | WindowedIntervalSpec;
export type EventSpec = ArrivalWatchSpec;
export type ScheduleSpec = OnceSpec | PlainIntervalSpec | DailySpec | EventSpec | ExtendedSpec;
export type SpecInput = Record<string, unknown>;

export const ZONED_TYPES = ['daily', 'weekly', 'monthly'];
const TYPES = ['once', 'interval', 'arrival_watch', ...ZONED_TYPES];
export const isKnownType = (type: unknown): boolean =>
  typeof type === 'string' && TYPES.includes(type);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86400_000,
  MINUTE = 60_000;

const own = (object: object, key: string): unknown =>
  Object.hasOwn(object, key) ? (object as SpecInput)[key] : undefined;
const minutesOf = (time: ClockTime) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

function time(value: unknown, label: string): ClockTime {
  if (typeof value !== 'string' || !TIME.test(value)) throw new Error(`Choose ${label} as HH:MM.`);
  return value;
}

function days(value: unknown): Weekday[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 7 ||
    value.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  )
    throw new Error('Choose one or more days of the week (0 = Sunday to 6 = Saturday).');
  return [...new Set(value)].sort((a, b) => a - b);
}

function scriptOf(value: unknown): ScheduleScript | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error('Choose a script as {name, input}.');
  const name = validateRoutineScriptName(own(value, 'name') as string);
  const input = own(value, 'input');
  if (input === undefined || input === null) return { name };
  if (typeof input !== 'object' || Array.isArray(input))
    throw new Error('Script input must be an object.');
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > ROUTINE_SCRIPT_LIMITS.maxInputExampleBytes)
    throw new Error(
      `Script input exceeds the ${ROUTINE_SCRIPT_LIMITS.maxInputExampleBytes}-byte limit.`,
    );
  return { name, input: input as Record<string, unknown> };
}

export function keepScript<T>(input: T, current: ScheduleSpec): T {
  const script = 'script' in current ? current.script : undefined;
  return script &&
    input &&
    typeof input === 'object' &&
    own(input, 'script') === undefined &&
    own(input, 'type') !== 'arrival_watch'
    ? { ...input, script }
    : input;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, format);
  }
  return format;
}

export function checkZone(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100)
    throw new Error('Choose an IANA timezone for this schedule.');
  try {
    formatter(value);
  } catch {
    throw new Error(
      `Choose a valid IANA timezone such as Europe/London, not "${value.slice(0, 60)}".`,
    );
  }
  return value;
}

export function normalizeSpec(
  input: unknown,
  { timezone = null }: { timezone?: string | null } = {},
): ScheduleSpec {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Schedule must be an object.');
  const type = own(input, 'type');
  if (typeof type !== 'string' || !TYPES.includes(type))
    throw new Error('Choose once, interval, daily, weekly or monthly.');
  const zone = () => checkZone(own(input, 'timezone') ?? timezone);
  if (type === 'arrival_watch') return normalizeArrivalSpec(input);
  const rawDelivery = own(input, 'delivery');
  if (rawDelivery !== undefined && rawDelivery !== 'message' && rawDelivery !== 'call')
    throw new Error('Choose delivery "message" or "call".');
  const script = scriptOf(own(input, 'script'));
  const options: ScheduleOptions = {
    ...(rawDelivery === 'call' ? { delivery: 'call' } : {}),
    ...(script ? { script } : {}),
  };
  if (type === 'once') return { type, at: own(input, 'at') as string, ...options };
  if (type === 'interval') {
    const minutes = own(input, 'minutes') as Minutes;
    const windowed = ['days', 'start', 'end'].some((key) => own(input, key) !== undefined);
    if (!windowed) return { type, minutes, ...options };
    const start = time(own(input, 'start'), 'when the window starts'),
      end = time(own(input, 'end'), 'when the window ends');
    if (start === end) throw new Error('Choose a window end different from its start.');
    return {
      type,
      minutes,
      days: days(own(input, 'days')),
      start,
      end,
      timezone: zone(),
      ...options,
    };
  }
  if (type === 'daily')
    return {
      type,
      time: own(input, 'time') as ClockTime,
      timezone: (own(input, 'timezone') ?? timezone) as string | null,
      ...options,
    };
  if (type === 'weekly')
    return {
      type,
      days: days(own(input, 'days')),
      time: time(own(input, 'time'), 'a time'),
      timezone: zone(),
      ...options,
    };
  const day = own(input, 'day') as MonthlySpec['day'];
  if (day !== 'last' && (!Number.isInteger(day) || day < 1 || day > 31))
    throw new Error('Choose a day of the month from 1 to 31, or "last".');
  return {
    type,
    day,
    time: time(own(input, 'time'), 'a time'),
    timezone: zone(),
    ...options,
  } as MonthlySpec;
}

export const isEvent = (spec: { type?: unknown } | null | undefined): spec is EventSpec =>
  spec?.type === 'arrival_watch';

export function isExtended(spec: ScheduleSpec): spec is ExtendedSpec {
  return (
    spec.type === 'weekly' ||
    spec.type === 'monthly' ||
    (spec.type === 'interval' && spec.days !== undefined)
  );
}

function wall(zone: string, at: Timestamp): number {
  const p = Object.fromEntries(
    formatter(zone)
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
  );
}

function instantOf(zone: string, local: number): Timestamp {
  const offsets = new Set([local - DAY_MS, local, local + DAY_MS].map((at) => wall(zone, at) - at));
  const exact = [...offsets]
    .map((offset) => local - offset)
    .filter((at) => wall(zone, at) === local);
  if (exact.length) return Math.min(...exact);
  let low = local - Math.max(...offsets),
    high = local - Math.min(...offsets);
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (wall(zone, middle) >= local) high = middle;
    else low = middle;
  }
  return high;
}

const lastDayOf = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

function slots(spec: ExtendedSpec, dayStart: number): number[] {
  const date = new Date(dayStart),
    weekday = date.getUTCDay();
  if (spec.type === 'weekly')
    return spec.days.includes(weekday) ? [dayStart + minutesOf(spec.time) * MINUTE] : [];
  if (spec.type === 'monthly') {
    const last = lastDayOf(date.getUTCFullYear(), date.getUTCMonth());
    const target = spec.day === 'last' ? last : Math.min(spec.day, last);
    return date.getUTCDate() === target ? [dayStart + minutesOf(spec.time) * MINUTE] : [];
  }
  if (!spec.days.includes(weekday)) return [];
  const start = minutesOf(spec.start),
    end = minutesOf(spec.end) + (minutesOf(spec.end) < start ? 1440 : 0);
  const out = [];
  for (let minute = start; minute <= end; minute += spec.minutes)
    out.push(dayStart + minute * MINUTE);
  return out;
}

export function nextExtended(spec: ExtendedSpec, after: Timestamp): Timestamp {
  if (
    spec.type === 'interval' &&
    (!Number.isSafeInteger(spec.minutes) || spec.minutes < 5 || spec.minutes > 1440)
  )
    throw new Error('A windowed interval must be 5-1440 minutes.');
  const zone = checkZone(spec.timezone);
  const today = Math.floor(wall(zone, after) / DAY_MS) * DAY_MS;
  const horizon = spec.type === 'monthly' ? 32 : 8;
  for (let day = today - DAY_MS; day <= today + horizon * DAY_MS; day += DAY_MS) {
    for (const local of slots(spec, day)) {
      const at = instantOf(zone, local);
      if (at > after) return at;
    }
  }
  throw new Error('Cannot find the next occurrence of this schedule.');
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

export function describeDays(list: Weekday[]): string {
  if (list.length === 7) return 'Every day';
  if (list.join() === '1,2,3,4,5') return 'Weekdays';
  if (list.join() === '0,6') return 'Weekends';
  const contiguous = list.length > 2 && list.every((day, i) => i === 0 || day === list[i - 1]! + 1);
  return contiguous
    ? `${DAY_NAMES[list[0]!]}–${DAY_NAMES[list.at(-1)!]}`
    : list.map((day) => DAY_NAMES[day]).join(', ');
}

export function describeSpec(spec: ScheduleSpec): string {
  if (spec.type === 'arrival_watch')
    return `Watch · ${describeSource(spec.source, spec.label)} · every ${spec.everyMinutes} minutes`;
  const suffix = `${spec.script ? ` · runs script ${spec.script.name} first` : ''}${spec.delivery === 'call' ? ' · call me' : ''}`;
  if (spec.type === 'once') return `Once at ${spec.at}${suffix}`;
  if (spec.type === 'daily') return `Daily at ${spec.time} (${spec.timezone})${suffix}`;
  if (spec.type === 'weekly')
    return `${describeDays(spec.days)} at ${spec.time} (${spec.timezone})${suffix}`;
  if (spec.type === 'monthly')
    return `Monthly on the ${spec.day === 'last' ? 'last day' : ordinal(spec.day)} at ${spec.time} (${spec.timezone})${suffix}`;
  if (spec.days)
    return `Every ${spec.minutes} minutes, ${describeDays(spec.days)} ${spec.start}–${spec.end} (${spec.timezone})${suffix}`;
  return `Every ${spec.minutes} minutes${suffix}`;
}
