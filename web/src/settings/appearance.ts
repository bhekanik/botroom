import { useCallback, useSyncExternalStore } from 'react';

export type AccentChoice = 'bot' | 'neutral';
export type MotionChoice = 'system' | 'reduce';

type Preference<T extends string> = {
  key: string;
  values: readonly T[];
  fallback: T;
  className: string;
  on: T;
};
const ACCENT: Preference<AccentChoice> = {
  key: 'botroom.accent',
  values: ['bot', 'neutral'],
  fallback: 'bot',
  className: 'accent-neutral',
  on: 'neutral',
};
const MOTION: Preference<MotionChoice> = {
  key: 'botroom.motion',
  values: ['system', 'reduce'],
  fallback: 'system',
  className: 'reduce-motion',
  on: 'reduce',
};

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function read<T extends string>(preference: Preference<T>): T {
  try {
    const saved = localStorage.getItem(preference.key);
    return preference.values.find((value) => value === saved) ?? preference.fallback;
  } catch {
    return preference.fallback;
  }
}

function apply<T extends string>(preference: Preference<T>, value: T) {
  document.documentElement.classList.toggle(preference.className, value === preference.on);
  for (const listener of listeners) listener();
}

function write<T extends string>(preference: Preference<T>, value: T) {
  try {
    localStorage.setItem(preference.key, value);
  } catch {}
  apply(preference, value);
}

export function followMotionElsewhere() {
  const sync = () => apply(MOTION, read(MOTION));
  const onStorage = (event: StorageEvent) => {
    if (event.key !== MOTION.key && event.key !== null) return;
    if (event.storageArea === localStorage) sync();
  };
  window.addEventListener('storage', onStorage);
  sync();
  return () => window.removeEventListener('storage', onStorage);
}

function usePreference<T extends string>(preference: Preference<T>) {
  const value = useSyncExternalStore(
    subscribe,
    () => read(preference),
    () => preference.fallback,
  );
  const set = useCallback((next: T) => write(preference, next), [preference]);
  return [value, set] as const;
}

export const useAccent = () => usePreference(ACCENT);
export const useMotion = () => usePreference(MOTION);
