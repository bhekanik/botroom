export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const FALLBACK_ZONES = [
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
const zoneNames = (): string[] =>
  typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone')
    : FALLBACK_ZONES;

export function zoneLabel(zone: string): string {
  return zone === 'UTC'
    ? 'UTC — Coordinated Universal Time'
    : `${zone.split('/').at(-1)!.replaceAll('_', ' ')} — ${zone.replaceAll('_', ' ')}`;
}

export function timezoneChoices(card: {
  currentTimezone?: string | null;
  suggestedTimezone?: string | null;
}): { zones: string[]; initial: string } {
  const zones = new Set(['UTC', ...zoneNames()]);
  for (const zone of [card.currentTimezone, card.suggestedTimezone, deviceZone()]) {
    if (
      typeof zone !== 'string' ||
      (zone !== 'UTC' && !/^[A-Za-z_]+\/[A-Za-z0-9_+/-]+$/.test(zone))
    )
      continue;
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      zones.add(zone);
    } catch {}
  }
  const initial =
    card.suggestedTimezone && zones.has(card.suggestedTimezone)
      ? card.suggestedTimezone
      : card.currentTimezone && zones.has(card.currentTimezone)
        ? card.currentTimezone
        : '';
  return { zones: [...zones].sort((a, b) => zoneLabel(a).localeCompare(zoneLabel(b))), initial };
}
