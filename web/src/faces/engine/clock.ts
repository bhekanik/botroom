// Adapted from milind-soni/OpenMausBot src/components/mascot-clock.ts @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)
import { useSyncExternalStore } from 'react';

import { documentHasClass, subscribeDocumentClass } from '../document-class';
import { FRAME_SLACK_MS, FULL_FRAME_MS } from './motion';

export type FaceFrame = (now: number) => number;

export interface FaceTicket {
  wake(by?: number): void;
  remove(): void;
}

export interface VisibilityWatch {
  observe(element: Element): void;
  unobserve(element: Element): void;
}

export interface ClockEnvironment {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(handle: number): void;
  setTimer(callback: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  watchVisibility(
    onChange: (changes: Array<{ target: Element; isIntersecting: boolean }>) => void,
  ): VisibilityWatch | null;
  documentHidden(): boolean;
  onDocumentVisibility(listener: () => void): void;
}

export interface FaceClock {
  add(frame: FaceFrame, element?: Element | null): FaceTicket;
  pending(): number;
}

interface Entry {
  frame: FaceFrame;
  due: number;
  onScreen: boolean;
}

const TIMER_LEAD_MS = 1;

function createFaceClock(env: ClockEnvironment): FaceClock {
  const entries = new Set<Entry>();
  const byElement = new Map<Element, Entry>();
  let frameHandle: number | null = null;
  let timerHandle: unknown = null;
  let hidden = false;
  let watch: VisibilityWatch | null | undefined;

  const schedule = () => {
    if (timerHandle !== null) {
      env.clearTimer(timerHandle);
      timerHandle = null;
    }
    if (frameHandle !== null || hidden) return;
    let next = Infinity;
    for (const entry of entries) if (entry.onScreen && entry.due < next) next = entry.due;
    if (next === Infinity) return;
    const wait = next - env.now() - FRAME_SLACK_MS;
    if (wait <= FULL_FRAME_MS) {
      frameHandle = env.requestFrame(run);
      return;
    }
    timerHandle = env.setTimer(() => {
      timerHandle = null;
      if (frameHandle === null && !hidden && entries.size) frameHandle = env.requestFrame(run);
    }, wait - TIMER_LEAD_MS);
  };

  const draw = (entry: Entry, now: number) => {
    let due = Infinity;
    try {
      due = entry.frame(now);
    } finally {
      entry.due = due;
    }
  };

  const run = (now: number) => {
    frameHandle = null;
    try {
      for (const entry of entries)
        if (entry.onScreen && entry.due <= now + FRAME_SLACK_MS) draw(entry, now);
    } finally {
      schedule();
    }
  };

  const start = () => {
    hidden = env.documentHidden();
    env.onDocumentVisibility(() => {
      hidden = env.documentHidden();
      if (!hidden) return schedule();
      if (frameHandle !== null) env.cancelFrame(frameHandle);
      if (timerHandle !== null) env.clearTimer(timerHandle);
      frameHandle = null;
      timerHandle = null;
    });
    watch = env.watchVisibility((changes) => {
      for (const change of changes) {
        const entry = byElement.get(change.target);
        if (entry) entry.onScreen = change.isIntersecting;
      }
      schedule();
    });
  };

  return {
    add(frame, element) {
      if (watch === undefined) start();
      const entry: Entry = { frame, due: -Infinity, onScreen: true };
      entries.add(entry);
      if (element && watch) {
        byElement.set(element, entry);
        watch.observe(element);
      }
      schedule();
      return {
        wake(by = -Infinity) {
          if (!entries.has(entry)) return;
          entry.due = Math.min(entry.due, by);
          schedule();
        },
        remove() {
          entries.delete(entry);
          if (element && byElement.get(element) === entry) {
            byElement.delete(element);
            watch?.unobserve(element);
          }
        },
      };
    },
    pending() {
      let count = 0;
      for (const entry of entries) if (entry.onScreen && entry.due !== Infinity) count++;
      return count;
    },
  };
}

function browserEnvironment(): ClockEnvironment {
  return {
    now: () => performance.now(),
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    watchVisibility: (onChange) =>
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(onChange, { rootMargin: '64px' })
        : null,
    documentHidden: () => document.visibilityState === 'hidden',
    onDocumentVisibility: (listener) => document.addEventListener('visibilitychange', listener),
  };
}

let shared: FaceClock | undefined;

export function faceClock(): FaceClock {
  shared ??= createFaceClock(browserEnvironment());
  return shared;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const REDUCED_MOTION_CLASS = 'reduce-motion';

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = globalThis.window?.matchMedia?.(REDUCED_MOTION);
  query?.addEventListener('change', onChange);
  const stopClass = subscribeDocumentClass(onChange);
  return () => {
    query?.removeEventListener('change', onChange);
    stopClass();
  };
}

const readReducedMotion = () =>
  (globalThis.window?.matchMedia?.(REDUCED_MOTION).matches ?? false) ||
  documentHasClass(REDUCED_MOTION_CLASS);

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}
