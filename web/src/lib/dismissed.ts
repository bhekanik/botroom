import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'botroom.dismissed';
const LIMIT = 200;

function saved(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((key) => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

let dismissed: ReadonlySet<string> = new Set(saved());
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const current = () => dismissed;

export function dismiss(key: string): void {
  dismissed = new Set([...new Set([...saved(), ...dismissed, key])].slice(-LIMIT));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...dismissed]));
  } catch {}
  for (const listener of listeners) listener();
}

export function useDismissed(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, current, current);
}
