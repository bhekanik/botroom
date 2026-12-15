import { describe, expect, it } from 'vitest';
import { activeWords, deviceHelp, orderDevices } from '../../src/settings/devices-data';

const now = new Date(2026, 11, 2, 15, 0).getTime();
const at = (day: number, hour = 9) => new Date(2026, 11, day, hour, 0).getTime();
const device = (over: Partial<Parameters<typeof deviceHelp>[0]> = {}) => ({
  id: 'a'.repeat(64),
  current: false,
  label: 'iPhone · Botroom app',
  createdAt: at(1),
  lastActiveAt: at(2),
  push: false,
  ...over,
});

describe('the Devices list', () => {
  it('says when a device was last active by calendar day', () => {
    expect(activeWords(at(2, 0), now)).toBe('Active today');
    expect(activeWords(at(1, 23), now)).toBe('Active yesterday');
    expect(activeWords(at(1, 23) - 5 * 86_400_000, now)).toBe('Active 6 days ago');
  });

  it('marks this device and a device that gets notifications', () => {
    expect(deviceHelp(device({ current: true }), now)).toBe('This device');
    expect(deviceHelp(device({ push: true }), now)).toBe('Active today · Gets notifications');
  });

  it('puts this device first, then the most recent', () => {
    const list = orderDevices([
      device({ id: 'old', lastActiveAt: at(1) }),
      device({ id: 'new', lastActiveAt: at(2) }),
      device({ id: 'here', current: true, lastActiveAt: at(1) }),
    ]);
    expect(list.map((row) => row.id)).toEqual(['here', 'new', 'old']);
  });
});
