import { useSyncExternalStore } from 'react';

export type StageTarget = { botId: string; chatId: string };

let current: StageTarget | null = null;
let lastClosed: { chatId: string; at: number } | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function openComputerStage(botId: string, chatId: string) {
  current = { botId, chatId };
  lastClosed = null;
  notify();
}

export function closeComputerStage() {
  if (!current) return;
  lastClosed = { chatId: current.chatId, at: Date.now() };
  current = null;
  notify();
}

export function stageRecentlyClosed(chatId: string) {
  return Boolean(lastClosed && lastClosed.chatId === chatId && Date.now() - lastClosed.at < 2000);
}

export const botActionsKey = (botId: string) => ['bot-computer-actions', botId] as const;

export function useComputerStage(): StageTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
    () => null,
  );
}
