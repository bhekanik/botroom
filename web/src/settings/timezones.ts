import type { Option } from '@/forms';

const FALLBACK = [
  'Africa/Harare',
  'Africa/Johannesburg',
  'America/Chicago',
  'America/Los_Angeles',
  'America/New_York',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'Pacific/Auckland',
];

export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function validZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || (zone !== 'UTC' && !/^[A-Za-z_]+\/[A-Za-z0-9_+/-]+$/.test(zone)))
    return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function zoneLabel(zone: string): string {
  return zone === 'UTC'
    ? 'UTC — Coordinated Universal Time'
    : `${zone.split('/').at(-1)!.replaceAll('_', ' ')} — ${zone.replaceAll('_', ' ')}`;
}

export function timezoneOptions(current: string | null): Option[] {
  const names =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : FALLBACK;
  const zones = new Set(['UTC', ...names]);
  for (const zone of [current, deviceTimezone()]) if (validZone(zone)) zones.add(zone);
  return [...zones]
    .map((zone) => ({ value: zone, label: zoneLabel(zone) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
