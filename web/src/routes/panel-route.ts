import { useCallback, useSyncExternalStore } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';

export const PANEL_TABS = ['details', 'memory', 'work', 'library', 'computer', 'trust'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];
export const isPanelTab = (value: unknown): value is PanelTab =>
  PANEL_TABS.some((tab) => tab === value);
export const TAB_LABELS: Record<PanelTab, string> = {
  details: 'Details',
  memory: 'Memory',
  work: 'Work',
  library: 'Library',
  computer: 'Computer',
  trust: 'Trust',
};

export function usePanelRoute() {
  const panel = useSearch({ strict: false, select: (search) => search.panel });
  const navigate = useNavigate();
  const tab = isPanelTab(panel) ? panel : undefined;
  const go = useCallback(
    (panel: PanelTab | undefined, replace = false) => {
      void navigate({
        to: '.',
        search: (prev) => ({ ...prev, panel, note: undefined }),
        replace,
      });
    },
    [navigate],
  );
  const openNote = useCallback(
    (note: string) => {
      void navigate({ to: '.', search: (prev) => ({ ...prev, panel: 'memory', note }) });
    },
    [navigate],
  );
  const open = useCallback((next: PanelTab = 'details') => go(next, !!tab), [go, tab]);
  const changeTab = useCallback((next: PanelTab) => go(next, true), [go]);
  const close = useCallback(() => go(undefined), [go]);
  const toggle = useCallback(
    (next: PanelTab = 'details') => (tab ? go(undefined) : go(next)),
    [go, tab],
  );
  return { tab, open, changeTab, openNote, close, toggle };
}

export const PANEL_MIN = 320;
export const PANEL_MAX = 480;
export const PANEL_DEFAULT = 380;
const WIDTH_KEY = 'botroom.panel.width';

function clampWidth(value: number): number {
  return Number.isFinite(value)
    ? Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, value)))
    : PANEL_DEFAULT;
}

function readWidth(): number {
  try {
    const raw = localStorage.getItem(WIDTH_KEY);
    return raw === null ? PANEL_DEFAULT : clampWidth(Number(raw));
  } catch {
    return PANEL_DEFAULT;
  }
}
export function writeWidth(value: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(clampWidth(value)));
  } catch {}
}

const widthListeners = new Set<() => void>();
let width = readWidth();

export function usePanelWidth() {
  const current = useSyncExternalStore(
    (listener) => {
      widthListeners.add(listener);
      return () => {
        widthListeners.delete(listener);
      };
    },
    () => width,
    () => PANEL_DEFAULT,
  );
  const set = useCallback((value: number, persist: boolean) => {
    width = clampWidth(value);
    if (persist) writeWidth(width);
    for (const listener of widthListeners) listener();
  }, []);
  return [current, set] as const;
}
