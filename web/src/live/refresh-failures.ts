import { useSyncExternalStore } from 'react';
import { ApiError } from '@/data';

const failed = new Map<string | null, ApiError>();
const listeners = new Set<() => void>();

const announce = () => {
  for (const listener of listeners) listener();
};

export function noteRefresh(chatId: string | null, error: unknown) {
  const next = error instanceof ApiError ? error : null;
  if (next ? failed.get(chatId) === next : !failed.has(chatId)) return;
  if (next) failed.set(chatId, next);
  else failed.delete(chatId);
  announce();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const refreshFailure = (chatId: string | null) => failed.get(chatId) ?? null;

export const useRefreshFailure = (chatId: string | null) =>
  useSyncExternalStore(subscribe, () => refreshFailure(chatId));
