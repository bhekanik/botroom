import { useEffect, useState } from 'react';

import { localDay, skyAt, usableZone, wallClock, type Sky } from './daylight';
import type { RoomClockTime } from './scene';

const EVERY_MS = 60_000;

export type Daylight = { sky: Sky; day: number; clock: RoomClockTime };

function read(zone: string): Daylight {
  const now = Date.now();
  const parts = wallClock(now, zone);
  return {
    sky: skyAt(now, zone),
    day: localDay(now, zone),
    clock: { hour: parts.hour, minute: parts.minute },
  };
}

const same = (a: Daylight, b: Daylight) =>
  a.day === b.day &&
  a.clock.hour === b.clock.hour &&
  a.clock.minute === b.clock.minute &&
  a.sky.phase === b.sky.phase &&
  a.sky.light === b.sky.light &&
  a.sky.lamps === b.sky.lamps &&
  a.sky.disc.kind === b.sky.disc.kind &&
  a.sky.disc.x === b.sky.disc.x &&
  a.sky.disc.y === b.sky.disc.y;

export function useDaylight(timeZone: string | null | undefined): Daylight {
  const zone = usableZone(timeZone);
  const [value, setValue] = useState(() => read(zone));
  useEffect(() => {
    const update = () =>
      setValue((current) => {
        const next = read(zone);
        return same(current, next) ? current : next;
      });
    update();
    const timer = window.setInterval(update, EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') update();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [zone]);
  return value;
}
