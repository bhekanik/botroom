import { useCallback, useEffect, useSyncExternalStore, type RefObject } from 'react';
import { usePanelRoute, type PanelTab } from '@/routes';

export type PanelSpot = 'schedules';

let requested: PanelSpot | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

function requestPanelSpot(spot: PanelSpot) {
  requested = spot;
  emit();
}
function takePanelSpot(spot: PanelSpot): boolean {
  if (requested !== spot) return false;
  requested = null;
  return true;
}
const pendingPanelSpot = () => requested;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useOpenPanelAt() {
  const panel = usePanelRoute();
  return useCallback(
    (tab: PanelTab, spot: PanelSpot) => {
      requestPanelSpot(spot);
      panel.open(tab);
    },
    [panel],
  );
}

export function usePanelSpot(spot: PanelSpot, ref: RefObject<HTMLElement | null>) {
  const wanted = useSyncExternalStore(subscribe, pendingPanelSpot, pendingPanelSpot) === spot;
  useEffect(() => {
    const el = ref.current;
    if (!wanted || !el || !takePanelSpot(spot)) return;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
  }, [wanted, spot, ref]);
}
