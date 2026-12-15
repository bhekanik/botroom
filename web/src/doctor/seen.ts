import { useSyncExternalStore } from 'react';

const KEY = 'botroom.doctor.seen';
const listeners = new Set<() => void>();
function read(): number {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}
export function markDoctorSeen(gaveUpAt: number | null) {
  if (!gaveUpAt || gaveUpAt <= read()) return;
  try {
    localStorage.setItem(KEY, String(gaveUpAt));
  } catch {}
  for (const listener of listeners) listener();
}
export function useDoctorSeen(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read,
    () => 0,
  );
}
