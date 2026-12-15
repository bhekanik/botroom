let active = false;
const listeners = new Set<() => void>();

export const playerActivity = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  snapshot: () => active,
  set(next: boolean) {
    if (next === active) return;
    active = next;
    for (const listener of listeners) listener();
  },
};
