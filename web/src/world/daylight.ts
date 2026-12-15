export const SKY_PHASES = ['dawn', 'day', 'golden', 'dusk', 'night'] as const;
export type SkyPhase = (typeof SKY_PHASES)[number];

export type Sky = {
  phase: SkyPhase;
  light: number;
  disc: { kind: 'sun' | 'moon'; x: number; y: number };
  lamps: boolean;
};

const LATITUDE = 45;
const NIGHT_BELOW = -6;
const LAMPS_BELOW = -2.5;
const GOLDEN_UNDER = 8;
const DAWN_UNTIL = 4;
const RAD = Math.PI / 180;

type Parts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, f);
  }
  return f;
}

export function usableZone(zone: string | null | undefined): string {
  for (const candidate of [zone, deviceZone()]) {
    if (!candidate) continue;
    try {
      formatter(candidate);
      return candidate;
    } catch {}
  }
  return 'UTC';
}

function deviceZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

export function wallClock(instant: number, zone: string): Parts {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of formatter(zone).formatToParts(instant))
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  };
}

function offsetMinutes(instant: number, zone: string): number {
  const p = wallClock(instant, zone);
  return Math.round(
    (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
      Math.floor(instant / 1000) * 1000) /
      60_000,
  );
}

export function localDay(instant: number, zone: string): number {
  const p = wallClock(instant, zone);
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000);
}

function sunAt(
  instant: number,
  zone: string,
): { altitude: number; morning: boolean; solarHour: number; dayOfYear: number } {
  const p = wallClock(instant, zone);
  const jan = offsetMinutes(Date.UTC(p.year, 0, 1, 12), zone);
  const jul = offsetMinutes(Date.UTC(p.year, 6, 1, 12), zone);
  const standard = Math.min(jan, jul);
  const summer = offsetMinutes(instant, zone) - standard;
  const south = jan > jul;
  const solarHour = (((p.hour + p.minute / 60 + p.second / 3600 - summer / 60) % 24) + 24) % 24;
  const dayOfYear = Math.floor(
    (Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 1)) / 86_400_000,
  );
  const declination = -23.44 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10)) * RAD;
  const latitude = (south ? -LATITUDE : LATITUDE) * RAD;
  const hourAngle = (solarHour - 12) * 15 * RAD;
  const altitude =
    Math.asin(
      Math.sin(latitude) * Math.sin(declination) +
        Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle),
    ) / RAD;
  return { altitude, morning: solarHour < 12, solarHour, dayOfYear };
}

const smooth = (lo: number, hi: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

export function skyAt(instant: number, zone: string): Sky {
  const { altitude, morning, solarHour } = sunAt(instant, zone);
  const phase: SkyPhase =
    altitude < NIGHT_BELOW
      ? 'night'
      : morning
        ? altitude < DAWN_UNTIL
          ? 'dawn'
          : 'day'
        : altitude < 0
          ? 'dusk'
          : altitude < GOLDEN_UNDER
            ? 'golden'
            : 'day';
  const light = Math.round(smooth(NIGHT_BELOW, 10, altitude) * 100) / 100;
  const sunUp = altitude >= NIGHT_BELOW + 2;
  const across = sunUp ? solarHour / 24 : ((solarHour + 12) % 24) / 24;
  const x = 0.14 + 0.72 * Math.max(0, Math.min(1, (across - 0.25) / 0.5));
  const height = sunUp
    ? Math.max(-0.2, altitude / 60)
    : Math.min(1, Math.max(0.25, -altitude / 40));
  const y = Math.max(0.16, Math.min(1.05, 0.88 - height * 0.72));
  return {
    phase,
    light,
    disc: { kind: sunUp ? 'sun' : 'moon', x: round(x), y: round(y) },
    lamps: altitude < LAMPS_BELOW,
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
