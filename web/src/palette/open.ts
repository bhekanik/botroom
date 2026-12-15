import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

export function setPaletteOpen(next: boolean) {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}
export const openPalette = () => setPaletteOpen(true);
export const isPaletteOpen = () => open;

export function usePaletteOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => open,
    () => false,
  );
}
