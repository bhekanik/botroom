import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { registerServiceWorker } from '@/pwa/register';

type FakeWorker = EventTarget & { state: string; postMessage: ReturnType<typeof vi.fn> };
const worker = (state: string): FakeWorker =>
  Object.assign(new EventTarget(), { state, postMessage: vi.fn() });

function fakeContainer(opts: { controller?: boolean; waiting?: boolean; rejects?: boolean } = {}) {
  const container = new EventTarget() as EventTarget & {
    controller: object | null;
    register: ReturnType<typeof vi.fn>;
  };
  container.controller = opts.controller ? {} : null;
  const registration = Object.assign(new EventTarget(), {
    waiting: opts.waiting ? worker('installed') : null,
    installing: null as FakeWorker | null,
    update: vi.fn().mockResolvedValue(undefined),
  });
  container.register = vi.fn(() =>
    opts.rejects ? Promise.reject(new Error('SecurityError')) : Promise.resolve(registration),
  );
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  return { container, registration };
}
type JsdomConsole = {
  on(event: 'jsdomError', listener: (error: Error) => void): void;
  removeListener(event: 'jsdomError', listener: (error: Error) => void): void;
};
function watchReload() {
  const reload = vi.fn();
  const page = (globalThis as unknown as { jsdom: { virtualConsole: JsdomConsole } }).jsdom;
  const seen = (error: Error) => {
    if (error.message.includes('navigation to another Document')) reload();
  };
  page.virtualConsole.on('jsdomError', seen);
  onTestFinished(() => page.virtualConsole.removeListener('jsdomError', seen));
  return reload;
}
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.restoreAllMocks();
});

describe('registerServiceWorker', () => {
  it('announces a new build once it has installed while the old one is in control, and applies it on request', async () => {
    const { registration } = fakeContainer({ controller: true });
    const onReady = vi.fn();
    registerServiceWorker(onReady);
    await flush();
    const next = worker('installing');
    registration.installing = next;
    registration.dispatchEvent(new Event('updatefound'));
    next.state = 'installed';
    next.dispatchEvent(new Event('statechange'));
    expect(onReady).toHaveBeenCalledTimes(1);
    onReady.mock.calls[0]![0]();
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('reloads once after a takeover, and never on a first install', async () => {
    const reload = watchReload();
    const update = fakeContainer({ controller: true });
    const stop = registerServiceWorker(vi.fn());
    await flush();
    expect(reload).not.toHaveBeenCalled();
    update.container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    update.container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    stop();

    reload.mockClear();
    const install = fakeContainer();
    registerServiceWorker(vi.fn());
    await flush();
    install.container.controller = {};
    install.container.dispatchEvent(new Event('controllerchange'));
    install.container.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
  });
});
