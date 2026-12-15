import { useSyncExternalStore } from 'react';
import type { WorkItem } from '@/data';

const confirmedWork = new Map<string, WorkItem>();
let confirmedWorkSnapshot: ReadonlyMap<string, WorkItem> = new Map();
const confirmedListeners = new Set<() => void>();

const publishConfirmedWork = () => {
  confirmedWorkSnapshot = new Map(confirmedWork);
  for (const listener of confirmedListeners) listener();
};

const subscribeConfirmedWork = (listener: () => void) => {
  confirmedListeners.add(listener);
  return () => {
    confirmedListeners.delete(listener);
  };
};

const getConfirmedWork = () => confirmedWorkSnapshot;

export function setConfirmedWork(key: string, item: WorkItem) {
  const existing = confirmedWork.get(key);
  if (existing && (existing.revision ?? 0) >= (item.revision ?? 0)) return;
  confirmedWork.set(key, item);
  publishConfirmedWork();
}

export function observeWorkItems(items: readonly WorkItem[]) {
  let changed = false;
  for (const item of items) {
    const existing = confirmedWork.get(item.id);
    if (
      !existing ||
      (item.revision ?? 0) > (existing.revision ?? 0) ||
      ((item.revision ?? 0) === (existing.revision ?? 0) &&
        !!item.pauseProblem &&
        !existing.pauseProblem)
    ) {
      confirmedWork.set(item.id, item);
      changed = true;
    }
  }
  if (changed) publishConfirmedWork();
}

export function useConfirmedWork() {
  return useSyncExternalStore(subscribeConfirmedWork, getConfirmedWork, getConfirmedWork);
}
