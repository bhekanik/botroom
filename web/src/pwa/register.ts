const UPDATE_CHECK_MS = 60 * 60 * 1000;

export type UpdateReady = (apply: () => void) => void;

export type PwaUpdateEvent =
  | 'registered'
  | 'workerInstalled'
  | 'controllerChange'
  | 'becameVisible';
export type PwaUpdateEffect = 'announce' | 'reload' | 'checkForUpdate';
export type PwaUpdateState = { hadController: boolean; reloading: boolean; lastCheck: number };
export type PwaUpdateFacts = {
  controller: boolean;
  waiting: boolean;
  visible: boolean;
  now: number;
};

export const pwaUpdateEvents: Record<
  PwaUpdateEvent,
  {
    rule: string;
    decide: (
      state: PwaUpdateState,
      facts: PwaUpdateFacts,
    ) => { state: PwaUpdateState; effect?: PwaUpdateEffect };
  }
> = {
  registered: {
    rule: 'A build already waiting when the app opens is announced, but only when an old build is in control.',
    decide: (state, facts) => ({
      state,
      effect: facts.waiting && facts.controller ? 'announce' : undefined,
    }),
  },
  workerInstalled: {
    rule: 'A new worker that finishes installing is announced while an old build is in control. The very first install has nothing to replace.',
    decide: (state, facts) => ({ state, effect: facts.controller ? 'announce' : undefined }),
  },
  controllerChange: {
    rule: 'The new worker took over after "Reload": reload once. A first install, or a second change, never reloads.',
    decide: (state) =>
      state.hadController && !state.reloading
        ? { state: { ...state, reloading: true }, effect: 'reload' }
        : { state },
  },
  becameVisible: {
    rule: 'An app resumed from the background asks the browser for an update, at most once an hour.',
    decide: (state, facts) =>
      !facts.visible || facts.now - state.lastCheck < UPDATE_CHECK_MS
        ? { state }
        : { state: { ...state, lastCheck: facts.now }, effect: 'checkForUpdate' },
  },
};

export function registerServiceWorker(onUpdateReady: UpdateReady): () => void {
  const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (!container) return () => {};
  let stopped = false;
  let state: PwaUpdateState = {
    hadController: !!container.controller,
    reloading: false,
    lastCheck: Date.now(),
  };
  const cleanups: Array<() => void> = [];

  const step = (event: PwaUpdateEvent, waiting = false): PwaUpdateEffect | undefined => {
    const next = pwaUpdateEvents[event].decide(state, {
      controller: !!container.controller,
      waiting,
      visible: document.visibilityState === 'visible',
      now: Date.now(),
    });
    state = next.state;
    return next.effect;
  };
  const announce = (worker: ServiceWorker) =>
    onUpdateReady(() => worker.postMessage({ type: 'SKIP_WAITING' }));

  const onControllerChange = () => {
    if (step('controllerChange') === 'reload') location.reload();
  };
  container.addEventListener('controllerchange', onControllerChange);
  cleanups.push(() => container.removeEventListener('controllerchange', onControllerChange));

  container
    .register('/sw.js', { scope: '/' })
    .then((registration) => {
      if (stopped) return;
      if (registration.waiting && step('registered', true) === 'announce')
        announce(registration.waiting);
      const onUpdateFound = () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && step('workerInstalled') === 'announce')
            announce(worker);
        });
      };
      registration.addEventListener('updatefound', onUpdateFound);
      cleanups.push(() => registration.removeEventListener('updatefound', onUpdateFound));

      const onVisible = () => {
        if (step('becameVisible') === 'checkForUpdate') registration.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', onVisible);
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisible));
    })
    .catch(() => {});

  return () => {
    stopped = true;
    for (const cleanup of cleanups) cleanup();
  };
}
