import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

let opener: HTMLElement | null = null;
export const helpOpener = () =>
  opener?.isConnected
    ? opener
    : document.querySelector<HTMLElement>(
        '[data-bot-row][tabindex="0"], [data-chat-row][tabindex="0"]',
      );

export function setHelpOpen(next: boolean) {
  if (open === next) return;
  open = next;
  if (next)
    opener =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
  for (const listener of listeners) listener();
}

export const useHelpOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => open,
    () => false,
  );
