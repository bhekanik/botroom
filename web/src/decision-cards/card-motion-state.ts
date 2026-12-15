import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { Row, TranscriptSplit } from '@/transcript';

export const SETTLE_MS = 240;

export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.classList.contains('reduce-motion') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

export type CardSpace = {
  settle: () => void;
};
export const CardSpaceContext = createContext<CardSpace | null>(null);
export const useCardSpace = () => useContext(CardSpaceContext);

type ExitingRow = {
  row: Row;
  zone: 'history' | 'tail';
  after: string | null;
  historyAfter: string | null;
  startedAt: number;
  clipPct: number;
};

function anchorIn(candidates: readonly Row[], targetKeys: ReadonlySet<string>): string | null {
  for (let index = candidates.length - 1; index >= 0; index--) {
    const key = candidates[index]!.key;
    if (targetKeys.has(key)) return key;
  }
  return null;
}

function insertExiting(rows: Row[], exiting: readonly ExitingRow[]): Row[] {
  if (!exiting.length) return rows;
  const next = [...rows];
  for (const exit of exiting) {
    if (exit.after === null) {
      next.splice(0, 0, exit.row);
      continue;
    }
    const index = next.findIndex((row) => row.key === exit.after);
    next.splice(index < 0 ? 0 : index + 1, 0, exit.row);
  }
  return next;
}

export function useSettlingTail(
  scope: string | null,
  split: TranscriptSplit,
  allowed: ReadonlySet<string>,
) {
  const previous = useRef<{
    scope: string | null;
    history: Row[];
    tail: Row[];
    exiting: ExitingRow[];
  } | null>(null);
  const settleStarts = useRef<{ scope: string | null; map: Map<string, number> }>({
    scope: null,
    map: new Map(),
  });
  const clipReaders = useRef<{ scope: string | null; map: Map<string, () => number> }>({
    scope: null,
    map: new Map(),
  });
  const noteSettle = useCallback(
    (key: string, startedAt: number) => {
      if (settleStarts.current.scope !== scope) settleStarts.current = { scope, map: new Map() };
      if (!settleStarts.current.map.has(key)) settleStarts.current.map.set(key, startedAt);
    },
    [scope],
  );
  const noteExitClip = useCallback(
    (key: string, readClip: () => number) => {
      if (clipReaders.current.scope !== scope) clipReaders.current = { scope, map: new Map() };
      clipReaders.current.map.set(key, readClip);
    },
    [scope],
  );
  const [, update] = useReducer((version: number) => version + 1, 0);
  const { history, tail } = split;
  const before = previous.current?.scope === scope ? previous.current : null;
  const reduced = prefersReducedMotion();
  const exiting = useMemo(() => {
    if (reduced || !before) return [];
    const historyKeys = new Set(history.map((row) => row.key));
    const tailKeys = new Set(tail.map((row) => row.key));
    const present = new Set([...historyKeys, ...tailKeys]);
    const hasLaterAfter = (anchor: string | null) => {
      if (anchor === null) return history.length > 0;
      const at = history.findIndex((row) => row.key === anchor);
      return at >= 0 ? at < history.length - 1 : history.length > 0;
    };
    const placedHistoryKeys = new Set(historyKeys);
    const placedTailKeys = new Set(tailKeys);
    const beforeTailIndex = new Map(before.tail.map((row, index) => [row.key, index]));
    const beforeHistoryIndex = new Map(before.history.map((row, index) => [row.key, index]));
    const kept: ExitingRow[] = [];
    for (const entry of before.exiting) {
      if (!allowed.has(entry.row.key) || present.has(entry.row.key)) continue;
      if (entry.zone === 'tail') {
        const beforeIndex = beforeTailIndex.get(entry.row.key) ?? -1;
        const beforeSlice = beforeIndex >= 0 ? before.tail.slice(0, beforeIndex) : [];
        const historyAfter =
          entry.historyAfter && placedHistoryKeys.has(entry.historyAfter)
            ? entry.historyAfter
            : anchorIn([...before.history, ...beforeSlice], placedHistoryKeys);
        if (hasLaterAfter(historyAfter)) {
          const after =
            entry.after && placedHistoryKeys.has(entry.after) ? entry.after : historyAfter;
          const liveClip =
            clipReaders.current.scope === scope
              ? (clipReaders.current.map.get(entry.row.key)?.() ?? 0)
              : 0;
          placedHistoryKeys.add(entry.row.key);
          kept.push({
            ...entry,
            zone: 'history',
            after,
            historyAfter: after,
            clipPct: Math.max(entry.clipPct, liveClip),
          });
          continue;
        }
        const after =
          entry.after && placedTailKeys.has(entry.after)
            ? entry.after
            : anchorIn(beforeSlice, placedTailKeys);
        placedTailKeys.add(entry.row.key);
        kept.push({ ...entry, after, historyAfter });
        continue;
      }
      const beforeIndex = beforeHistoryIndex.get(entry.row.key) ?? -1;
      const after =
        entry.after && placedHistoryKeys.has(entry.after)
          ? entry.after
          : anchorIn(
              beforeIndex >= 0 ? before.history.slice(0, beforeIndex) : [],
              placedHistoryKeys,
            );
      placedHistoryKeys.add(entry.row.key);
      kept.push({ ...entry, after, historyAfter: after });
    }
    const keptKeys = new Set(kept.map(({ row }) => row.key));
    const now = performance.now();
    const settledAt = (key: string) =>
      settleStarts.current.scope === scope ? (settleStarts.current.map.get(key) ?? now) : now;
    const droppedHistory: ExitingRow[] = [];
    for (let index = 0; index < before.history.length; index++) {
      const row = before.history[index]!;
      if (
        row.kind === 'card' &&
        allowed.has(row.key) &&
        !present.has(row.key) &&
        !keptKeys.has(row.key)
      ) {
        const after = anchorIn(before.history.slice(0, index), placedHistoryKeys);
        placedHistoryKeys.add(row.key);
        droppedHistory.push({
          row,
          zone: 'history',
          after,
          historyAfter: after,
          startedAt: settledAt(row.key),
          clipPct: 0,
        });
      }
    }
    const droppedTail: ExitingRow[] = [];
    for (let index = 0; index < before.tail.length; index++) {
      const row = before.tail[index]!;
      if (
        row.kind === 'card' &&
        allowed.has(row.key) &&
        !present.has(row.key) &&
        !keptKeys.has(row.key)
      ) {
        const historyAfter = anchorIn(
          [...before.history, ...before.tail.slice(0, index)],
          placedHistoryKeys,
        );
        if (hasLaterAfter(historyAfter)) {
          placedHistoryKeys.add(row.key);
          droppedTail.push({
            row,
            zone: 'history',
            after: historyAfter,
            historyAfter,
            startedAt: settledAt(row.key),
            clipPct: 0,
          });
        } else {
          placedTailKeys.add(row.key);
          droppedTail.push({
            row,
            zone: 'tail',
            after: anchorIn(before.tail.slice(0, index), placedTailKeys),
            historyAfter,
            startedAt: settledAt(row.key),
            clipPct: 0,
          });
        }
      }
    }
    return [...kept, ...droppedHistory, ...droppedTail];
  }, [reduced, before, allowed, tail, history, scope]);

  const nextHistory = useMemo(
    () =>
      reduced
        ? history
        : insertExiting(
            history,
            exiting.filter((entry) => entry.zone === 'history'),
          ),
    [reduced, history, exiting],
  );
  const nextTail = useMemo(
    () =>
      reduced
        ? tail
        : insertExiting(
            tail,
            exiting.filter((entry) => entry.zone === 'tail'),
          ),
    [reduced, tail, exiting],
  );

  useLayoutEffect(() => {
    previous.current = { scope, history: nextHistory, tail: nextTail, exiting };
  }, [scope, nextHistory, nextTail, exiting]);

  const finishExit = (key: string) => {
    const current = previous.current;
    if (current?.scope !== scope) return;
    if (settleStarts.current.scope === scope) settleStarts.current.map.delete(key);
    if (clipReaders.current.scope === scope) clipReaders.current.map.delete(key);
    const removed = current.exiting.find(({ row }) => row.key === key);
    previous.current = {
      ...current,
      history: current.history.filter((row) => row.key !== key),
      tail: current.tail.filter((row) => row.key !== key),
      exiting: current.exiting
        .filter(({ row }) => row.key !== key)
        .map((entry) => ({
          ...entry,
          after: entry.after === key ? (removed?.after ?? null) : entry.after,
          historyAfter:
            entry.historyAfter === key ? (removed?.historyAfter ?? null) : entry.historyAfter,
        })),
    };
    update();
  };
  const exitKeys = new Set(exiting.map(({ row }) => row.key));
  const exitStarts = new Map(exiting.map(({ row, startedAt }) => [row.key, startedAt]));
  const exitClips = new Map(exiting.map(({ row, clipPct }) => [row.key, clipPct]));
  return {
    history: nextHistory,
    tail: nextTail,
    exitKeys,
    exitStarts,
    exitClips,
    noteSettle,
    noteExitClip,
    finishExit,
  };
}

const NONE: ReadonlySet<string> = new Set();
export function useFreshKeys(
  scope: string | null,
  ready: boolean,
  keys: readonly string[],
): ReadonlySet<string> {
  const seen = useRef<{ scope: string | null; keys: Set<string> } | null>(null);
  const known = ready && seen.current && seen.current.scope === scope ? seen.current.keys : null;
  const fresh = known ? new Set(keys.filter((key) => !known.has(key))) : NONE;
  useEffect(() => {
    if (!ready) {
      seen.current = null;
      return;
    }
    let current = seen.current;
    if (!current || current.scope !== scope) current = seen.current = { scope, keys: new Set() };
    for (const key of keys) current.keys.add(key);
  });
  return fresh;
}

const presented = new Set<string>();
export function useFirstPresentation(id: string): boolean {
  const [first] = useState(() => !presented.has(id));
  useEffect(() => {
    presented.add(id);
  }, [id]);
  return first;
}
