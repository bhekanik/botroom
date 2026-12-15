const STAMP_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
};

export function stampZone(timezone: unknown): { zone: string; configured: boolean } {
  if (typeof timezone !== 'string' || !timezone) return { zone: 'UTC', configured: false };
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return { zone: timezone, configured: true };
  } catch {
    return { zone: 'UTC', configured: false };
  }
}

export function formatStamp(ms: number, zone: string): string {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of new Intl.DateTimeFormat(undefined, {
    ...STAMP_FORMAT,
    timeZone: zone,
  }).formatToParts(ms))
    parts[type] = value;
  const offset = parts.timeZoneName === 'GMT' ? 'GMT+00:00' : parts.timeZoneName;
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year} ${parts.hour}:${parts.minute} ${offset}`;
}

const OFFSET_OR_ZULU = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;
const PLAIN_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?$/;
const WALL_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
};
const zoned = (ms: number, zone: string) => ({
  timezone: zone,
  iso: new Date(ms).toISOString(),
  local: formatStamp(ms, zone),
});

function wallTimeAsUtcMs(epochMs: number, zone: string): number {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-CA', {
    ...WALL_FORMAT,
    timeZone: zone,
  }).formatToParts(epochMs))
    parts[type] = value;
  const subMs = ((epochMs % 1000) + 1000) % 1000;
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
    subMs,
  );
}

function parsePlainIsoInZone(time: string, zone: string): number {
  const match = PLAIN_ISO.exec(time);
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const ms = match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, '0'));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59)
    return Number.NaN;
  const utcWall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(utcWall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  )
    return Number.NaN;
  const offsetAt = (epochMs: number) => wallTimeAsUtcMs(epochMs, zone) - epochMs;
  const dayMs = 86_400_000;
  const baseOffset = offsetAt(utcWall);
  const beforeOffset = offsetAt(utcWall - dayMs);
  const offsets = new Set<number>([
    beforeOffset,
    baseOffset,
    offsetAt(utcWall - baseOffset),
    offsetAt(utcWall + dayMs),
  ]);
  const exact: number[] = [];
  for (const offset of offsets) {
    const candidate = utcWall - offset;
    if (wallTimeAsUtcMs(candidate, zone) === utcWall) exact.push(candidate);
  }
  if (exact.length > 0) return Math.min(...exact);
  return utcWall - beforeOffset;
}

type TemporalLike = {
  Instant: { from(time: string): { epochMilliseconds: number } };
  PlainDateTime: {
    from(time: string): {
      toZonedDateTime(
        zone: string,
        options: { disambiguation: 'compatible' },
      ): { epochMilliseconds: number };
    };
  };
};
type DatetimeArgs =
  | { timezone?: unknown; convert?: { time?: unknown; from?: unknown; to?: unknown } }
  | null
  | undefined;

export function datetimeTool(
  args: DatetimeArgs,
  {
    now,
    timezone,
    temporal = (globalThis as { Temporal?: TemporalLike }).Temporal,
  }: { now: number; timezone: unknown; temporal?: TemporalLike | null },
) {
  const fallback = stampZone(timezone);
  const requireZone = (value: unknown) => {
    const checked = stampZone(value);
    if (!checked.configured)
      throw new Error(
        `Unknown timezone ${JSON.stringify(value)}. Use an IANA name such as Europe/London or UTC.`,
      );
    return checked.zone;
  };
  if (args?.convert !== undefined) {
    const { time } = args.convert;
    if (typeof time !== 'string' || !time.trim())
      throw new Error('convert.time is an ISO 8601 date-time, such as 2026-11-06T09:00.');
    const from = requireZone(args.convert.from),
      to = requireZone(args.convert.to);
    let instant: number;
    if (temporal) {
      try {
        instant = OFFSET_OR_ZULU.test(time)
          ? temporal.Instant.from(time).epochMilliseconds
          : temporal.PlainDateTime.from(time).toZonedDateTime(from, {
              disambiguation: 'compatible',
            }).epochMilliseconds;
      } catch {
        throw new Error(
          `Couldn’t read ${JSON.stringify(time)} as an ISO 8601 date-time, such as 2026-11-06T09:00.`,
        );
      }
    } else {
      instant = OFFSET_OR_ZULU.test(time) ? Date.parse(time) : parsePlainIsoInZone(time, from);
      if (!Number.isFinite(instant))
        throw new Error(
          `Couldn’t read ${JSON.stringify(time)} as an ISO 8601 date-time, such as 2026-11-06T09:00.`,
        );
    }
    return { from: zoned(instant, from), to: zoned(instant, to) };
  }
  const zone = args?.timezone === undefined ? fallback.zone : requireZone(args.timezone);
  return { now: zoned(now, zone), workspaceTimezone: fallback.configured ? fallback.zone : null };
}
