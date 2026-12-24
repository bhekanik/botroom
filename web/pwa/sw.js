'use strict';

const BUILD_ID = '__BUILD_ID__';
const PRECACHE = /*__PRECACHE__*/ [];
const CACHE_PREFIX = 'botroom-shell-';
const CACHE = CACHE_PREFIX + BUILD_ID;
const OFFLINE_PAGE = '/offline.html';
const PRECACHED = new Set(PRECACHE);

const APP_ROUTES = [
  /^\/$/,
  /^\/sign-in$/,
  /^\/needs-you$/,
  /^\/search$/,
  /^\/doctor$/,
  /^\/g\/[^/]+$/,
  /^\/b\/[^/]+$/,
  /^\/b\/[^/]+\/chats$/,
  /^\/b\/[^/]+\/c\/[^/]+$/,
];

function route(request, origin) {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== origin) return null;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return null;
  if (
    request.mode === 'navigate' &&
    (!request.destination || request.destination === 'document') &&
    APP_ROUTES.some((pattern) => pattern.test(url.pathname))
  )
    return 'navigate';
  if (
    /^\/assets\/[^/]+$/.test(url.pathname) ||
    (request.mode !== 'navigate' && PRECACHED.has(url.pathname))
  )
    return 'asset';
  return null;
}

async function navigate(request) {
  try {
    return await fetch(request);
  } catch {
    const page = await cacheMatch(OFFLINE_PAGE);
    return (
      page ??
      new Response('You’re offline. Botroom needs a connection to your server.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

async function cacheMatch(request) {
  try {
    return await (await caches.open(CACHE)).match(request);
  } catch {
    return undefined;
  }
}

async function asset(event) {
  const hit = await cacheMatch(event.request);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.put(event.request, copy))
        .catch(() => {}),
    );
  }
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      ),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'CLEAR_STALE_NOTIFICATIONS') {
    event.waitUntil(clearStaleNotifications(event.data));
  }
});

function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const flat = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return '';
  return flat.length <= maxLen ? flat : flat.slice(0, maxLen - 1).trimEnd() + '…';
}

function validTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : null;
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 512) return undefined;
  if (/^\/(?!\/)[^\s\\]*$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

async function updateAppBadge(count) {
  if (typeof count !== 'number' || !Number.isFinite(count)) return;
  const nav = self.navigator;
  if (!nav) return;
  try {
    const n = Math.max(0, Math.trunc(count));
    if (n > 0 && typeof nav.setAppBadge === 'function') await nav.setAppBadge(n);
    else if (n === 0 && typeof nav.clearAppBadge === 'function') await nav.clearAppBadge();
  } catch {}
}

async function markChatRead(chatId) {
  try {
    const res = await fetch(
      `/api/v1/workspace?chat=${encodeURIComponent(chatId)}&transcript=none`,
      { credentials: 'same-origin', headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return;
    const envelope = await res.json();
    const attention = envelope && envelope.data && envelope.data.attention;
    const context = attention && typeof attention.context === 'string' ? attention.context : null;
    if (!context) return;
    const items = Array.isArray(attention.items) ? attention.items : [];
    let through = 0;
    for (const item of items) {
      if (
        item &&
        item.chatId === chatId &&
        item.kind === 'result' &&
        typeof item.eventId === 'number' &&
        item.eventId > through
      ) {
        through = item.eventId;
      }
    }
    if (through < 1) return;
    await fetch('/api/v1/attention/read-through', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ context, chatId, through }),
    });
  } catch {}
}

async function clearStaleNotifications(criteria) {
  if (typeof criteria?.badge === 'number') {
    await updateAppBadge(criteria.badge);
  }
  if (!self.registration || typeof self.registration.getNotifications !== 'function') return;
  const now = typeof criteria?.now === 'number' ? criteria.now : Date.now();
  const activeCards = Array.isArray(criteria?.activeCards) ? new Set(criteria.activeCards) : null;
  const unreadChats = Array.isArray(criteria?.unreadChats) ? new Set(criteria.unreadChats) : null;
  const list = await self.registration.getNotifications();
  for (const notification of list) {
    const info =
      notification.data && typeof notification.data === 'object' ? notification.data : {};
    const expiresAt = validTimestamp(info.expiresAt);
    if (expiresAt !== null && expiresAt <= now) {
      notification.close();
      continue;
    }
    if ((info.kind === 'needs-you' || info.kind === 'escalation') && activeCards) {
      if (typeof info.cardId === 'string' && !activeCards.has(info.cardId)) {
        notification.close();
        continue;
      }
    }
    if (info.kind === 'result' && unreadChats && typeof info.chatId === 'string') {
      if (!unreadChats.has(info.chatId)) {
        notification.close();
      }
    }
  }
}

self.addEventListener('fetch', (event) => {
  const kind = route(event.request, self.location.origin);
  if (kind === 'navigate') event.respondWith(navigate(event.request));
  else if (kind === 'asset') event.respondWith(asset(event));
});

function describePush(raw) {
  let data = null;
  try {
    data = raw ? raw.json() : null;
  } catch {}
  const url = safePath(data && data.url);
  const body = cleanText(data && data.body, 240);
  const subtitle = cleanText(data && data.subtitle, 80);
  const chatId = typeof data?.chatId === 'string' ? data.chatId.slice(0, 128) : undefined;
  const cardId = typeof data?.cardId === 'string' ? data.cardId.slice(0, 128) : undefined;
  const expiresAt = validTimestamp(data && data.expiresAt);
  const timestamp = validTimestamp(data && data.timestamp);
  const image = safeImageUrl(data && data.imageUrl);
  const silent = data?.priority === 'passive';
  const badge =
    typeof data?.badge === 'number' && Number.isFinite(data.badge) ? Math.trunc(data.badge) : null;
  const extras = {
    ...(timestamp ? { timestamp } : {}),
    ...(image ? { image } : {}),
    ...(silent ? { silent: true } : {}),
  };
  if (data && data.v === 1 && (data.kind === 'needs-you' || data.kind === 'escalation')) {
    const name =
      typeof data.botName === 'string' && data.botName.trim()
        ? data.botName.trim().slice(0, 60)
        : 'A bot';
    const asks = Number.isInteger(data.asks) && data.asks > 1 ? Math.min(data.asks, 99) : 1;
    const title = subtitle ? `${name} · ${subtitle}` : name;
    const fallback = asks > 1 ? `Needs you · ${asks} asks` : 'Needs you';
    const message = body ? (asks > 1 ? `${body} (${asks} asks)` : body) : fallback;
    const actionTitle =
      cardId && /^(?:policy|approval|setting)-/.test(cardId) ? 'Review' : 'Respond';
    return {
      title,
      badge,
      options: {
        body: message,
        tag:
          typeof data.cardId === 'string' && data.cardId
            ? `card:${data.cardId.slice(0, 58)}`
            : typeof data.tag === 'string'
              ? data.tag.slice(0, 64)
              : undefined,
        actions: [{ action: 'open', title: actionTitle }],
        ...extras,
        data: { url, kind: data.kind, chatId, cardId, expiresAt },
      },
    };
  }
  if (data && data.v === 1 && data.kind === 'result') {
    const name =
      typeof data.botName === 'string' && data.botName.trim()
        ? data.botName.trim().slice(0, 60)
        : 'A bot';
    return {
      title: name,
      badge,
      options: {
        body: body || 'Your task has ended. A reply is waiting.',
        tag: typeof data.tag === 'string' ? data.tag.slice(0, 64) : undefined,
        actions: [
          ...(chatId ? [{ action: 'mark-read', title: 'Mark as read' }] : []),
          { action: 'open', title: 'Open' },
        ],
        ...extras,
        data: { url, kind: 'result', chatId, cardId, expiresAt },
      },
    };
  }
  if (data && data.v === 1 && data.kind === 'test')
    return {
      title: 'Botroom',
      options: { body: 'Notifications are on for this device.', tag: 'test', data: { url: '/' } },
    };
  const RELEASE = {
    held: 'held for your approval',
    failed: 'failed; the live release is unchanged',
    'rolled-back': 'rolled back to the previous release',
    'low-disk': 'is live, but the server disk is low; free space before the next release',
    'fetch-failed':
      'is live, but the server cannot get new code from GitHub; new releases cannot start',
  };
  if (
    data &&
    data.v === 1 &&
    data.kind === 'release' &&
    Object.prototype.hasOwnProperty.call(RELEASE, data.state)
  ) {
    const commit =
      typeof data.commit === 'string' && /^[0-9a-f]{7}$/.test(data.commit) ? ` ${data.commit}` : '';
    return {
      title: 'Botroom release',
      options: {
        body: `Release${commit} ${RELEASE[data.state]}`,
        tag: `release${commit.replace(' ', '-')}`,
        data: { url: '/' },
      },
    };
  }
  return { title: 'Botroom', options: { body: 'Something needs you', data: { url: '/' } } };
}

function safePath(value) {
  return typeof value === 'string' && /^\/(?!\/)[^\s\\]*$/.test(value) && value.length < 512
    ? value
    : '/';
}

self.addEventListener('push', (event) => {
  const { title, options, badge } = describePush(event.data);
  event.waitUntil(
    Promise.all([
      clearStaleNotifications({ now: Date.now() }).catch(() => {}),
      updateAppBadge(badge),
      self.registration.showNotification(title, {
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        ...options,
      }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const info =
    event.notification.data && typeof event.notification.data === 'object'
      ? event.notification.data
      : {};
  if (event.action === 'mark-read' && typeof info.chatId === 'string' && info.chatId) {
    event.waitUntil(markChatRead(info.chatId));
    return;
  }
  const path = safePath(info.url);
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) {
        try {
          await open.focus();
          if (typeof open.postMessage === 'function' && typeof MessageChannel === 'function') {
            const handled = await new Promise((resolve) => {
              const channel = new MessageChannel();
              const timer = setTimeout(() => resolve(false), 250);
              channel.port1.onmessage = () => {
                clearTimeout(timer);
                resolve(true);
              };
              try {
                open.postMessage(
                  {
                    type: 'OPEN_NOTIFICATION',
                    url: path,
                    chatId: typeof info.chatId === 'string' ? info.chatId : undefined,
                    cardId: typeof info.cardId === 'string' ? info.cardId : undefined,
                  },
                  [channel.port2],
                );
              } catch {
                clearTimeout(timer);
                resolve(false);
              }
            });
            if (handled) return;
          }
          if (typeof open.navigate === 'function' && (await open.navigate(url))) return;
        } catch {}
      }
      await self.clients.openWindow(url);
    })(),
  );
});
