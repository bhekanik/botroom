import { useSyncExternalStore } from 'react';
import { PANEL_MIN } from '@/routes';

export const SIDEBAR_WIDTH = 272;
export const RAIL_WIDTH = 64;
export const READABLE_MIN = 360;
export const PANEL_SHEET_QUERY = `(max-width: ${RAIL_WIDTH + READABLE_MIN + PANEL_MIN - 1}px)`;

export type WorkspaceLayout = {
  rail: boolean;
  held: boolean;
  panelWidth: number;
};

function workspaceLayout({
  viewport,
  panelOpen,
  panelWidth,
  collapsed,
}: {
  viewport: number;
  panelOpen: boolean;
  panelWidth: number;
  collapsed: boolean;
}): WorkspaceLayout {
  const held = panelOpen && viewport - SIDEBAR_WIDTH - panelWidth < READABLE_MIN;
  const rail = collapsed || held;
  const room = viewport - (rail ? RAIL_WIDTH : SIDEBAR_WIDTH) - READABLE_MIN;
  return {
    rail,
    held,
    panelWidth: panelOpen ? Math.max(PANEL_MIN, Math.min(panelWidth, room)) : panelWidth,
  };
}

const COLLAPSED_KEY = 'botroom.sidebar.collapsed';
const collapsedListeners = new Set<() => void>();
let collapsed = readCollapsed();

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSidebarCollapsed(value: boolean) {
  collapsed = value;
  try {
    localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0');
  } catch {}
  for (const listener of collapsedListeners) listener();
}

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(
    (listener) => {
      collapsedListeners.add(listener);
      return () => {
        collapsedListeners.delete(listener);
      };
    },
    () => collapsed,
    () => false,
  );
}

export function useWorkspaceLayout({
  panelOpen,
  panelWidth,
}: {
  panelOpen: boolean;
  panelWidth: number;
}): WorkspaceLayout {
  return workspaceLayout({
    viewport: useViewportWidth(),
    panelOpen,
    panelWidth,
    collapsed: useSidebarCollapsed(),
  });
}

export function useViewportWidth(): number {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('resize', listener);
      return () => window.removeEventListener('resize', listener);
    },
    () => window.innerWidth,
    () => 1440,
  );
}
