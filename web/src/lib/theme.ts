import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'botroom.theme';
const listeners = new Set<() => void>();
let pageChoice: ThemeChoice | undefined;

function read(): ThemeChoice {
  if (pageChoice !== undefined) return pageChoice;
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}
function storageChanged(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  if (event.storageArea && event.storageArea !== localStorage) return;
  pageChoice = undefined;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', storageChanged);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', storageChanged);
  };
}
function systemDark() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}
export function applyTheme(choice: ThemeChoice = read()) {
  const dark = choice === 'system' ? systemDark() : choice === 'dark';
  document.documentElement.classList.toggle('dark', dark);
}

export function useTheme() {
  const choice = useSyncExternalStore(subscribe, read, (): ThemeChoice => 'system');
  useEffect(() => {
    applyTheme(choice);
    if (choice !== 'system' || typeof matchMedia !== 'function') return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => applyTheme('system');
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [choice]);
  const setTheme = useCallback((next: ThemeChoice) => {
    try {
      localStorage.setItem(KEY, next);
      pageChoice = undefined;
    } catch {
      pageChoice = next;
    }
    applyTheme(next);
    for (const listener of listeners) listener();
  }, []);
  return { theme: choice, setTheme };
}

export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.classList.contains('reduce-motion') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}
