import { useSyncExternalStore } from 'react';

let apply: (() => void) | null = null;
const listeners = new Set<() => void>();

export function setUpdateReady(next: (() => void) | null) {
  apply = next;
  for (const listener of listeners) listener();
}

export function useUpdateReady(): (() => void) | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => apply,
    () => null,
  );
}
