import { useSyncExternalStore } from 'react';

export type OptimisticEntry<P> =
  | { phase: 'pending'; payload: P }
  | { phase: 'failed'; payload: P; reason: string; retry: () => void };

export type OptimisticPhase = 'delayed' | 'dispatched';

export const OPTIMISTIC_PHASES = {
  delayed: { undoable: true },
  dispatched: { undoable: false },
} as const satisfies Record<OptimisticPhase, { undoable: boolean }>;

export type OptimisticRun = {
  undo: () => boolean;
};

export type OptimisticOptions = {
  delayMs?: number;
  failure: (error: unknown) => string;
};

export type OptimisticStore<P> = ReturnType<typeof createOptimistic<P>>;

export function createOptimistic<P>() {
  const entries = new Map<string, OptimisticEntry<P>>();
  const runs = new Map<
    string,
    { attempt: symbol; phase: OptimisticPhase; timer: ReturnType<typeof setTimeout> | null }
  >();
  let snapshot: ReadonlyMap<string, OptimisticEntry<P>> = new Map();
  const listeners = new Set<() => void>();
  const publish = () => {
    snapshot = new Map(entries);
    for (const listener of listeners) listener();
  };
  const current = (id: string, attempt: symbol) => runs.get(id)?.attempt === attempt;
  const forget = (id: string) => {
    const run = runs.get(id);
    if (run?.timer) clearTimeout(run.timer);
    runs.delete(id);
    entries.delete(id);
    publish();
  };

  const store = {
    get: (id: string): OptimisticEntry<P> | undefined => snapshot.get(id),
    phase: (id: string): OptimisticPhase | undefined => runs.get(id)?.phase,
    pending: (id: string) => entries.get(id)?.phase === 'pending',
    entries: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    run(
      id: string,
      payload: P,
      send: () => Promise<void>,
      options: OptimisticOptions,
    ): OptimisticRun {
      const previous = runs.get(id);
      if (previous?.timer) clearTimeout(previous.timer);
      const attempt = Symbol(id);
      const go = async () => {
        const run = runs.get(id);
        if (!run || run.attempt !== attempt) return;
        run.timer = null;
        run.phase = 'dispatched';
        try {
          await send();
          if (current(id, attempt)) forget(id);
        } catch (error) {
          if (!current(id, attempt)) return;
          entries.set(id, {
            phase: 'failed',
            payload,
            reason: options.failure(error),
            retry: () => {
              store.run(id, payload, send, options);
            },
          });
          publish();
        }
      };
      const delay = options.delayMs ?? 0;
      runs.set(id, {
        attempt,
        phase: 'delayed',
        timer:
          delay > 0
            ? setTimeout(() => {
                void go();
              }, delay)
            : null,
      });
      entries.set(id, { phase: 'pending', payload });
      publish();
      if (delay <= 0) void go();
      return {
        undo: () => {
          const run = runs.get(id);
          if (!run || run.attempt !== attempt || !OPTIMISTIC_PHASES[run.phase].undoable)
            return false;
          forget(id);
          return true;
        },
      };
    },
    dismiss(id: string) {
      if (runs.has(id)) forget(id);
    },
  };
  return store;
}

export function useOptimistic<P>(
  store: OptimisticStore<P>,
): ReadonlyMap<string, OptimisticEntry<P>> {
  return useSyncExternalStore(store.subscribe, store.entries, store.entries);
}
