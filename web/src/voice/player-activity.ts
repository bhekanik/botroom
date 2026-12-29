import type { PlayerState } from './player-types';

let active: PlayerState | null = null;
const listeners = new Set<() => void>();

export const playerActivity = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  snapshot: () => active,
  set(next: PlayerState | null) {
    if (next === active) return;
    active = next;
    for (const listener of listeners) listener();
  },
};
