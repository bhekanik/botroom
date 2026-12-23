import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

if (process.env.VITEST_LOW_CPU === '1') {
  configure({ asyncUtilTimeout: 4_000 });
}

afterEach(() => {
  cleanup();
  if (typeof window === 'undefined') return;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

if (typeof HTMLElement !== 'undefined') {
  const scroller = (element: HTMLElement) => element.classList.contains('overflow-y-auto');
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      return 40;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return scroller(this) ? 100_000 : 40;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return 720;
    },
  });
}

if (typeof document !== 'undefined') {
  Performance.prototype.getEntriesByType ??= () => [];
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.checkVisibility = () => true;
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
  document.elementsFromPoint = () => [];
  const style = document.createElement('style');
  style.textContent =
    '[popover] { display: block !important } [data-ui-sdk-announcer] { display: none }';
  document.head.append(style);
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
