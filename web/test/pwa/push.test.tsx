import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SERVER_KEY = 'BEl6' + 'A'.repeat(83);
const bytes = (b64url: string) =>
  Uint8Array.from(
    atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4)),
    (c) => c.charCodeAt(0),
  );

type Sub = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => unknown;
  unsubscribe: ReturnType<typeof vi.fn>;
};
const sub = (key: string, endpoint = 'https://fcm.googleapis.com/send/abc'): Sub => ({
  endpoint,
  options: { applicationServerKey: bytes(key).buffer as ArrayBuffer },
  toJSON: () => ({ endpoint, keys: { p256dh: 'P256', auth: 'AUTH' } }),
  unsubscribe: vi.fn().mockResolvedValue(true),
});

let existing: Sub | null;
let subscribeCalls: unknown[];
let requests: { path: string; body: unknown }[];
let permission: NotificationPermission;
let asked: number;
let fail: Record<string, number>;
let held: boolean;

function install(opts: { ua?: string; standalone?: boolean; supported?: boolean } = {}) {
  const pushManager = {
    getSubscription: async () => existing,
    subscribe: async (options: unknown) => {
      subscribeCalls.push(options);
      existing = sub(SERVER_KEY);
      return existing;
    },
  };
  const reg = { active: {}, pushManager };
  if (opts.supported === false) {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    Reflect.deleteProperty(window, 'PushManager');
  } else {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => reg, ready: Promise.resolve(reg) },
    });
    Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  }
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: Object.assign(function () {}, {
      get permission() {
        return permission;
      },
      requestPermission: async () => {
        asked += 1;
        return permission;
      },
    }),
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({ matches: !!opts.standalone && q.includes('standalone'), media: q }),
  });
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    opts.ua ?? 'Mozilla/5.0 (Linux; Android 15) Chrome/130',
  );
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, body });
      if (fail[path]) return new Response(JSON.stringify({ error: 'no' }), { status: fail[path] });
      const result =
        path === '/api/v1/push'
          ? { publicKey: SERVER_KEY }
          : path === '/api/v1/push/test'
            ? { delivered: true }
            : { subscribed: held && path !== '/api/v1/push/subscriptions/remove' };
      return new Response(JSON.stringify({ data: result }), { status: 200 });
    }),
  );
}

beforeEach(() => {
  existing = null;
  subscribeCalls = [];
  requests = [];
  permission = 'default';
  asked = 0;
  fail = {};
  held = true;
  vi.resetModules();
});
afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'PushManager');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signing out', () => {
  it('removing the subscription never throws, with or without one', async () => {
    install();
    const { disablePush } = await import('@/notifications/push');
    await expect(disablePush()).resolves.toBeUndefined();
    existing = sub(SERVER_KEY);
    fail['/api/v1/push/subscriptions/remove'] = 500;
    await expect(disablePush()).resolves.toBeUndefined();
    expect(existing.unsubscribe).toHaveBeenCalled();
  });
});

describe('on load', () => {
  it('renews a kept subscription under this sign-in without asking', async () => {
    permission = 'granted';
    install();
    existing = sub(SERVER_KEY);
    const { renewPush } = await import('@/notifications/push');
    await expect(renewPush()).resolves.toBe(true);
    expect(asked).toBe(0);
    expect(subscribeCalls).toEqual([]);
    expect(requests).toContainEqual({
      path: '/api/v1/push/subscriptions',
      body: { endpoint: existing.endpoint, keys: { p256dh: 'P256', auth: 'AUTH' }, renew: true },
    });
  });

  it('a renew the server does not hold for this account reads as off', async () => {
    permission = 'granted';
    held = false;
    install();
    existing = sub(SERVER_KEY);
    const { renewPush } = await import('@/notifications/push');
    await expect(renewPush()).resolves.toBe(false);
  });

  it('a renew after the signing key changed sends the old endpoint so the server can replace it', async () => {
    permission = 'granted';
    install();
    const old = sub('B' + 'C'.repeat(86), 'https://fcm.googleapis.com/send/old');
    existing = old;
    const { renewPush } = await import('@/notifications/push');
    await expect(renewPush()).resolves.toBe(true);
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(subscribeCalls).toHaveLength(1);
    expect(requests).toContainEqual({
      path: '/api/v1/push/subscriptions',
      body: {
        endpoint: 'https://fcm.googleapis.com/send/abc',
        keys: { p256dh: 'P256', auth: 'AUTH' },
        renew: true,
        previousEndpoint: 'https://fcm.googleapis.com/send/old',
      },
    });
  });

  it('Turn on registers the browser for whoever is signed in, with no renew', async () => {
    permission = 'granted';
    install();
    existing = sub('B' + 'C'.repeat(86), 'https://fcm.googleapis.com/send/old');
    const { enablePush } = await import('@/notifications/push');
    await expect(enablePush()).resolves.toEqual({ ok: true });
    expect(requests).toContainEqual({
      path: '/api/v1/push/subscriptions',
      body: {
        endpoint: 'https://fcm.googleapis.com/send/abc',
        keys: { p256dh: 'P256', auth: 'AUTH' },
      },
    });
  });

  it.each(['default', 'denied'] as const)(
    'a browser whose permission is %s is never prompted and sends nothing',
    async (state) => {
      permission = state;
      install();
      existing = sub(SERVER_KEY);
      const { renewPush } = await import('@/notifications/push');
      await expect(renewPush()).resolves.toBe(false);
      expect(asked).toBe(0);
      expect(requests).toEqual([]);
    },
  );

  it('a browser with permission but no subscription does not subscribe', async () => {
    permission = 'granted';
    install();
    const { renewPush } = await import('@/notifications/push');
    await expect(renewPush()).resolves.toBe(false);
    expect(asked).toBe(0);
    expect(subscribeCalls).toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe('the settings rows', () => {
  it('can be tried again after the browser fails the permission request', async () => {
    install();
    Object.assign(window.Notification, {
      requestPermission: async () => {
        throw new Error('no prompt');
      },
    });
    const { fireEvent, render, screen, waitFor } = await import('@testing-library/react');
    const { PushRows } = await import('@/settings/PushRows');
    render(<PushRows />);
    const enable = screen.getByRole<HTMLButtonElement>('button', { name: 'Enable' });
    await waitFor(() => expect(enable.disabled).toBe(false));
    fireEvent.click(enable);
    await screen.findByText('Couldn’t turn notifications on. Try again.');
    expect(enable.disabled).toBe(false);
  });
});
