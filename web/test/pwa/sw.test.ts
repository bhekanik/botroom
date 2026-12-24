import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderServiceWorker } from '../../pwa/vite-plugin';

const ORIGIN = 'https://botroom.example';
const TEMPLATE = readFileSync(join(import.meta.dirname, '..', '..', 'pwa', 'sw.js'), 'utf8');

type Listener = (event: FakeEvent) => void;
type FakeEvent = {
  request?: { method: string; url: string; mode: string; destination?: string };
  data?: unknown;
  notification?: { data: unknown; close(): void };
  responded?: Promise<Response>;
  waits: Promise<unknown>[];
  respondWith(p: Response | Promise<Response>): void;
  waitUntil(p: Promise<unknown>): void;
};

function fakeCaches(store: Map<string, Map<string, Response>>) {
  const key = (r: string | { url: string }) => (typeof r === 'string' ? ORIGIN + r : r.url);
  return {
    opened: [] as string[],
    async open(name: string) {
      this.opened.push(name);
      if (!store.has(name)) store.set(name, new Map());
      const entries = store.get(name)!;
      return {
        match: async (r: string | { url: string }) => entries.get(key(r))?.clone(),
        put: async (r: { url: string }, res: Response) => {
          entries.set(key(r), res);
        },
        addAll: async (urls: string[]) => {
          for (const url of urls) entries.set(key(url), new Response(`precached ${url}`));
        },
      };
    },
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
  };
}

function load(
  opts: {
    buildId?: string;
    precache?: string[];
    store?: Map<string, Map<string, Response>>;
    reply?: (url: string) => Response;
  } = {},
) {
  const store = opts.store ?? new Map<string, Map<string, Response>>();
  const listeners = new Map<string, Listener>();
  const network: string[] = [];
  const caches = fakeCaches(store);
  let skipped = 0;
  const source = renderServiceWorker(
    TEMPLATE,
    opts.buildId ?? 'build-a',
    opts.precache ?? ['/offline.html', '/assets/app-aaa.js'],
  );
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const delivered: { data: Record<string, unknown>; closed: boolean; close: () => void }[] = [];
  const opened: string[] = [];
  const windows: {
    url: string;
    focus: () => Promise<void>;
    navigate?: (url: string) => Promise<unknown>;
    postMessage?: (message: unknown, transfer?: unknown[]) => void;
    focused?: boolean;
    navigatedTo?: string;
  }[] = [];
  const badges: (number | null)[] = [];
  const fetchCalls: { url: string; init?: RequestInit }[] = [];
  const scope = {
    location: { origin: ORIGIN },
    navigator: {
      setAppBadge: async (n: number) => {
        badges.push(n);
      },
      clearAppBadge: async () => {
        badges.push(0);
      },
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        const item = {
          data: (options.data as Record<string, unknown>) ?? {},
          closed: false,
          close() {
            item.closed = true;
          },
        };
        delivered.push(item);
      },
      getNotifications: async () => delivered.filter((item) => !item.closed),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url: string) => {
        opened.push(url);
      },
    },
    addEventListener: (name: string, fn: Listener) => {
      listeners.set(name, fn);
    },
    skipWaiting: () => {
      skipped++;
    },
  };
  vm.runInNewContext(source, {
    self: scope,
    caches,
    URL,
    Response,
    MessageChannel,
    setTimeout,
    clearTimeout,
    fetch: async (request: { url: string } | string, init?: RequestInit) => {
      const url = typeof request === 'string' ? request : request.url;
      network.push(url);
      fetchCalls.push({ url, init });
      const response = opts.reply ? opts.reply(url) : new Response(`network ${url}`);
      Object.defineProperty(response, 'type', { value: 'basic' });
      return response;
    },
  });
  const event = (init: Partial<FakeEvent>): FakeEvent => {
    const e: FakeEvent = {
      waits: [],
      respondWith(p) {
        this.responded = Promise.resolve(p);
      },
      waitUntil(p) {
        this.waits.push(p);
      },
      ...init,
    };
    return e;
  };
  const request = async (
    path: string,
    init: { method?: string; mode?: string; origin?: string; destination?: string } = {},
  ) => {
    const e = event({
      request: {
        method: init.method ?? 'GET',
        url: (init.origin ?? ORIGIN) + path,
        mode: init.mode ?? 'no-cors',
        ...(init.destination ? { destination: init.destination } : {}),
      },
    });
    listeners.get('fetch')!(e);
    const response = e.responded ? await e.responded : null;
    await Promise.all(e.waits);
    return response;
  };
  const lifecycle = async (name: 'install' | 'activate') => {
    const e = event({});
    listeners.get(name)!(e);
    await Promise.all(e.waits);
  };
  const push = async (data: unknown) => {
    const e = event({
      data:
        data === undefined
          ? null
          : {
              json: () => {
                if (typeof data === 'string') throw new SyntaxError('not json');
                return data;
              },
            },
    });
    listeners.get('push')!(e);
    await Promise.all(e.waits);
  };
  const click = async (data: unknown, action = '') => {
    let closed = false;
    const e = event({
      action,
      notification: {
        data,
        close: () => {
          closed = true;
        },
      },
    } as Partial<FakeEvent>);
    listeners.get('notificationclick')!(e);
    await Promise.all(e.waits);
    return closed;
  };
  return {
    shown,
    delivered,
    opened,
    badges,
    fetchCalls,
    windows,
    push,
    click,
    store,
    network,
    caches,
    request,
    lifecycle,
    listeners,
    message: async (data: unknown) => {
      const e = event({ data });
      listeners.get('message')!(e);
      await Promise.all(e.waits);
    },
    skipped: () => skipped,
  };
}

describe('what the worker intercepts', () => {
  it('leaves the API, the event stream, uploads, writes, other origins and everything unlisted to the browser', async () => {
    const sw = load();
    for (const path of [
      '/api/v1/workspace',
      '/api/v1/events',
      '/api/attachments/a1',
      '/api/auth/session',
      '/api',
      '/classic',
      '/app.js',
      '/sw.js',
      '/manifest.webmanifest',
      '/b/x/c/y/z',
    ]) {
      expect(await sw.request(path, { mode: 'navigate' }), `navigate ${path}`).toBeNull();
      expect(await sw.request(path), `fetch ${path}`).toBeNull();
    }
    expect(await sw.request('/assets/app-aaa.js', { method: 'POST' })).toBeNull();
    expect(await sw.request('/', { mode: 'navigate', method: 'POST' })).toBeNull();
    expect(
      await sw.request('/assets/app-aaa.js', { origin: 'https://elsewhere.example' }),
    ).toBeNull();
    expect(
      await sw.request('/', { mode: 'navigate', origin: 'https://elsewhere.example' }),
    ).toBeNull();
    expect(await sw.request('/b/x')).toBeNull();
    expect(await sw.request('/b/x', { mode: 'navigate', destination: 'iframe' })).toBeNull();
    expect(sw.network).toEqual([]);
    expect(sw.caches.opened).toEqual([]);
  });
});

describe('page loads', () => {
  it('gives a signed-out device the network page, never a stored one from a signed-in session', async () => {
    let signedIn = true;
    const sw = load({ reply: () => new Response(signedIn ? 'bots and chats' : 'sign in') });
    await sw.lifecycle('install');
    expect(
      await (await sw.request('/', { mode: 'navigate', destination: 'document' }))!.text(),
    ).toBe('bots and chats');
    signedIn = false;
    expect(await (await sw.request('/', { mode: 'navigate' }))!.text()).toBe('sign in');
  });
});

describe('releases', () => {
  it('installs into its own build-keyed cache and waits instead of taking over', async () => {
    const sw = load({ buildId: 'build-b' });
    await sw.lifecycle('install');
    expect([...sw.store.keys()]).toEqual(['botroom-shell-build-b']);
    expect(sw.skipped()).toBe(0);
    await sw.message({ type: 'SKIP_WAITING' });
    expect(sw.skipped()).toBe(1);
    await sw.message({ type: 'something else' });
    expect(sw.skipped()).toBe(1);
  });

  it("drops the old build's cache when it activates, so an old asset is never served for a new release", async () => {
    const store = new Map<string, Map<string, Response>>();
    store.set(
      'botroom-shell-build-a',
      new Map([[`${ORIGIN}/assets/app-OLD.js`, new Response('old build')]]),
    );
    store.set('someone-elses-cache', new Map());
    const next = load({
      buildId: 'build-b',
      store,
      precache: ['/offline.html', '/assets/app-NEW.js'],
    });
    await next.lifecycle('install');
    await next.lifecycle('activate');
    expect([...store.keys()].sort()).toEqual(['botroom-shell-build-b', 'someone-elses-cache']);
    const res = await next.request('/assets/app-OLD.js');
    expect(await res!.text()).toContain('network');
  });
});

describe('push notifications', () => {
  it('shows the bot’s name, explicit message text, subtitle, and safe link while ignoring unknown fields', async () => {
    const sw = load();
    await sw.push({
      v: 1,
      kind: 'needs-you',
      botName: 'Researcher',
      url: '/b/bot-1/c/chat-2?card=approval-9',
      tag: 'abc',
      chatId: 'chat-2',
      cardId: 'approval-9',
      body: 'Send invoice to Sam?',
      title: 'INJECTED TITLE',
    });
    await sw.push({
      v: 1,
      kind: 'result',
      botName: 'ButlerBot',
      url: '/b/b/c/c?card=received-7',
      tag: 'chat-tag',
      chatId: 'c',
      body: 'Booked your train for 9:15.',
      title: 'INJECTED TITLE',
      text: 'INJECTED reply',
    });
    await sw.push({
      v: 1,
      kind: 'escalation',
      botName: 'Quill',
      url: '/g/g1?card=gq%3A12%3A0',
      asks: 1,
      tag: 'room-tag',
      chatId: 'gchat',
      cardId: 'gq:12:0',
      subtitle: 'Weekend trip',
      body: 'Can you confirm the Friday venue?',
      title: 'INJECTED TITLE',
    });
    await sw.push({
      v: 1,
      kind: 'needs-you',
      botName: 'FallbackBot',
      url: '/b/b2/c/c2?card=intent-1',
      tag: 'fallback-tag',
    });
    expect(sw.shown.map((n) => n.title)).toEqual([
      'Researcher',
      'ButlerBot',
      'Quill · Weekend trip',
      'FallbackBot',
    ]);
    expect(sw.shown[0]!.options).toMatchObject({
      body: 'Send invoice to Sam?',
      tag: 'card:approval-9',
      data: { url: '/b/bot-1/c/chat-2?card=approval-9', kind: 'needs-you', cardId: 'approval-9' },
    });
    expect(sw.shown[1]!.options).toMatchObject({
      body: 'Booked your train for 9:15.',
      tag: 'chat-tag',
      data: { url: '/b/b/c/c?card=received-7', kind: 'result', chatId: 'c' },
    });
    expect(sw.shown[2]!.options).toMatchObject({
      body: 'Can you confirm the Friday venue?',
      tag: 'card:gq:12:0',
      data: { url: '/g/g1?card=gq%3A12%3A0', kind: 'escalation', cardId: 'gq:12:0' },
    });
    expect(sw.shown[3]!.options).toMatchObject({
      body: 'Needs you',
      tag: 'fallback-tag',
    });
    expect(JSON.stringify(sw.shown)).not.toContain('INJECTED');
    expect(sw.network).toEqual([]);
    expect(sw.caches.opened).toEqual([]);
  });

  it('automatically closes resolved, read, and expired notifications on CLEAR_STALE_NOTIFICATIONS', async () => {
    const sw = load();
    await sw.push({
      v: 1,
      kind: 'needs-you',
      botName: 'PA',
      url: '/b/b1/c/c1?card=policy-1',
      tag: 't1',
      chatId: 'c1',
      cardId: 'policy-1',
      body: 'Approve transfer',
    });
    await sw.push({
      v: 1,
      kind: 'needs-you',
      botName: 'PA',
      url: '/b/b1/c/c1?card=policy-2',
      tag: 't1',
      chatId: 'c1',
      cardId: 'policy-2',
      body: 'Expired card',
      expiresAt: 1000,
    });
    await sw.push({
      v: 1,
      kind: 'needs-you',
      botName: 'PA',
      url: '/b/b1/c/c1?card=policy-3',
      tag: 't1',
      chatId: 'c1',
      cardId: 'policy-3',
      body: 'Still active',
      expiresAt: 9_000_000_000_000,
    });
    await sw.push({
      v: 1,
      kind: 'result',
      botName: 'PA',
      url: '/b/b1/c/c1',
      tag: 't1',
      chatId: 'c1',
      body: 'Done!',
    });

    await sw.message({
      type: 'CLEAR_STALE_NOTIFICATIONS',
      activeCards: ['policy-3'],
      unreadChats: [],
      now: 5000,
    });

    expect(sw.delivered.map((n) => n.closed)).toEqual([true, true, false, true]);
  });

  it('only keeps links that are paths inside the app', async () => {
    const sw = load();
    for (const url of [
      'https://evil.example/x',
      '//evil.example/x',
      'javascript:alert(1)',
      '/\\evil',
      '/a b',
      42,
      null,
      '/' + 'x'.repeat(600),
    ])
      await sw.push({ v: 1, kind: 'needs-you', botName: 'N', url });
    for (const n of sw.shown)
      expect((n.options.data as { url: string }).url, JSON.stringify(n.options.data)).toBe('/');
  });

  it('a tap routes an already-open tab via OPEN_NOTIFICATION without reloading the page', async () => {
    const sw = load();
    const messages: unknown[] = [];
    let navigated = false;
    sw.windows.push({
      url: `${ORIGIN}/`,
      focus: async () => {},
      navigate: async () => {
        navigated = true;
        return {};
      },
      postMessage: (msg, transfer) => {
        messages.push(msg);
        const port = (transfer as MessagePort[] | undefined)?.[0];
        port?.postMessage({ ok: true });
      },
    });
    await sw.click({ url: '/b/b1/c/c1?card=policy-1', chatId: 'c1', cardId: 'policy-1' });
    expect(messages).toEqual([
      {
        type: 'OPEN_NOTIFICATION',
        url: '/b/b1/c/c1?card=policy-1',
        chatId: 'c1',
        cardId: 'policy-1',
      },
    ]);
    expect(navigated).toBe(false);
    expect(sw.opened).toEqual([]);
  });

  it('a tap opens the link, in a new window when the open one can’t be moved', async () => {
    const sw = load();
    sw.windows.push({ url: `${ORIGIN}/`, focus: async () => {}, navigate: async () => null });
    await sw.click({ url: '/needs-you' });
    expect(sw.opened).toEqual([`${ORIGIN}/needs-you`]);
  });

  it('sets actions, timestamp, image, passive silent mode, app badge, and handles mark-read in background', async () => {
    const sw = load({
      reply: (url) => {
        if (url.startsWith('/api/v1/workspace')) {
          return new Response(
            JSON.stringify({
              data: {
                attention: {
                  context: 'ctx-1',
                  items: [{ chatId: 'c1', kind: 'result', eventId: 42 }],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: { saved: true } }), { status: 200 });
      },
    });
    await sw.push({
      v: 1,
      kind: 'result',
      botName: 'PA',
      url: '/b/b1/c/c1',
      chatId: 'c1',
      body: 'Chart ready',
      imageUrl: 'https://cdn.example/chart.png',
      timestamp: 1_700_000_000_000,
      priority: 'passive',
      badge: 3,
    });
    expect(sw.shown[0]!.options.actions).toEqual([
      { action: 'mark-read', title: 'Mark as read' },
      { action: 'open', title: 'Open' },
    ]);
    expect(sw.shown[0]!.options.image).toBe('https://cdn.example/chart.png');
    expect(sw.shown[0]!.options.timestamp).toBe(1_700_000_000_000);
    expect(sw.shown[0]!.options.silent).toBe(true);
    expect(sw.badges).toEqual([3]);

    await sw.click({ url: '/b/b1/c/c1', chatId: 'c1' }, 'mark-read');
    expect(sw.opened).toEqual([]);
    const post = sw.fetchCalls.find((call) => call.url === '/api/v1/attention/read-through');
    expect(post?.init?.method).toBe('POST');
    expect(JSON.parse(String(post?.init?.body))).toEqual({
      context: 'ctx-1',
      chatId: 'c1',
      through: 42,
    });

    await sw.message({
      type: 'CLEAR_STALE_NOTIFICATIONS',
      activeCards: [],
      unreadChats: [],
      badge: 0,
    });
    expect(sw.badges).toEqual([3, 0]);
  });
});
