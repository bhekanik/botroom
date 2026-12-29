import { useSyncExternalStore, type MouseEvent } from 'react';

let open = false;
let origin: { x: number; y: number } | undefined;
const listeners = new Set<() => void>();

export function setPaletteOpen(next: boolean, source?: HTMLElement) {
  if (open === next) return;
  if (next) {
    const rect = source?.getBoundingClientRect();
    origin = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined;
  }
  open = next;
  for (const listener of listeners) listener();
}
export const openPalette = (event: MouseEvent<HTMLElement>) =>
  setPaletteOpen(true, event.currentTarget);

export function paletteOrigin(top: string) {
  return origin ? `calc(50% - 50vw + ${origin.x}px) calc(${origin.y}px - ${top})` : 'top center';
}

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
