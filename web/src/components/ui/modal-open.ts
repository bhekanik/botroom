import { useLayoutEffect, type RefObject } from 'react';

let open = 0;
let shell: HTMLElement | null = null;
let settingsOpen = false;

function syncInert() {
  shell?.toggleAttribute('inert', settingsOpen || open > 0);
}

export function modalMounted(): () => void {
  open++;
  syncInert();
  return () => {
    open--;
    syncInert();
  };
}

export function useModalFlag(isOpen: boolean | undefined): void {
  useLayoutEffect(() => (isOpen ? modalMounted() : undefined), [isOpen]);
}

export function useWorkspaceShell(
  shellRef: RefObject<HTMLElement | null>,
  settings: boolean,
): void {
  useLayoutEffect(() => {
    shell = shellRef.current;
    settingsOpen = settings;
    syncInert();
    return () => {
      shell = null;
    };
  }, [shellRef, settings]);
}
