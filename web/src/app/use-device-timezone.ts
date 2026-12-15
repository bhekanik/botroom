import { useEffect, useRef } from 'react';
import { setTimezone, viewerIsOwner } from '@/data';
import { useWorkspace } from '@/workspace-context';

const KEY = 'botroom.device-timezone';

function deviceZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && zone.includes('/') ? zone : null;
  } catch {
    return null;
  }
}

function alreadySent(zone: string): boolean {
  try {
    return localStorage.getItem(KEY) === zone;
  } catch {
    return true;
  }
}

function remember(zone: string) {
  try {
    localStorage.setItem(KEY, zone);
  } catch {}
}

export function useDeviceTimezone() {
  const { state, refresh } = useWorkspace();
  const saved = state.settings.timezone;
  const owner = viewerIsOwner(state);
  const sending = useRef(false);
  useEffect(() => {
    if (!owner) return;
    const follow = () => {
      if (document.visibilityState !== 'visible' || sending.current) return;
      const zone = deviceZone();
      if (!zone || alreadySent(zone)) return;
      if (zone === saved) {
        remember(zone);
        return;
      }
      sending.current = true;
      void setTimezone({ timezone: zone })
        .then(() => {
          remember(zone);
          return refresh();
        })
        .catch(() => {})
        .finally(() => {
          sending.current = false;
        });
    };
    follow();
    document.addEventListener('visibilitychange', follow);
    return () => document.removeEventListener('visibilitychange', follow);
  }, [owner, saved, refresh]);
}
