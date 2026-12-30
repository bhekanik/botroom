import type { BotroomSetup } from '../src/bridge.ts';

declare global {
  interface Window {
    botroomSetup: BotroomSetup;
  }
}

export const { botroomSetup } = window;
export const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
