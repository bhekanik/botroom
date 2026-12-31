import { useEffect, useSyncExternalStore } from 'react';
import type { Attention, WorkspaceState } from '@/data';
import { linuxApp } from '@/lib';

export type NotificationState = { enabled: boolean; quiet: boolean; status: string };

const OFF_STATUS = 'Off. Permission is asked only when you turn them on.';
const ON_STATUS = 'On for this page. Stale alerts clear automatically.';
const STORAGE_KEY = 'botroom.notifications';

function stored(): { enabled: boolean; quiet: boolean } {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as {
      enabled?: unknown;
      quiet?: unknown;
    } | null;
    return {
      enabled: value ? value.enabled === true : linuxApp() !== undefined,
      quiet: value?.quiet === true,
    };
  } catch {
    return { enabled: false, quiet: false };
  }
}
function remember({ enabled, quiet }: NotificationState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, quiet }));
  } catch {}
}
function initial(): NotificationState {
  const saved = stored();
  const enabled =
    saved.enabled && typeof Notification !== 'undefined' && Notification.permission === 'granted';
  return { enabled, quiet: saved.quiet, status: enabled ? ON_STATUS : OFF_STATUS };
}
let current: NotificationState = initial();
let context: string | null | undefined;
let seen = new Set<string>();
const activeNotices = new Map<string, Notification>();
const listeners = new Set<() => void>();

function set(next: Partial<NotificationState>) {
  current = { ...current, ...next };
  remember(current);
  for (const listener of listeners) listener();
}

function closeAllActive() {
  for (const notice of activeNotices.values()) {
    try {
      notice.close();
    } catch {}
  }
  activeNotices.clear();
}

async function clearStaleServiceWorkerNotifications(
  activeCards: string[],
  unreadChats: string[],
  badge?: number,
) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg || !(await reg.pushManager?.getSubscription())) return;
    if (typeof reg.getNotifications === 'function') {
      const now = Date.now();
      const cardSet = new Set(activeCards);
      const chatSet = new Set(unreadChats);
      const list = await reg.getNotifications();
      for (const notice of list) {
        const info =
          notice.data && typeof notice.data === 'object'
            ? (notice.data as Record<string, unknown>)
            : {};
        const expiresAt = typeof info.expiresAt === 'number' ? info.expiresAt : null;
        if (expiresAt !== null && expiresAt <= now) {
          notice.close();
          continue;
        }
        if (
          (info.kind === 'needs-you' || info.kind === 'escalation') &&
          typeof info.cardId === 'string' &&
          !cardSet.has(info.cardId)
        ) {
          notice.close();
          continue;
        }
        if (
          info.kind === 'result' &&
          typeof info.chatId === 'string' &&
          !chatSet.has(info.chatId)
        ) {
          notice.close();
        }
      }
    }
    reg.active?.postMessage({
      type: 'CLEAR_STALE_NOTIFICATIONS',
      activeCards,
      unreadChats,
      badge,
      now: Date.now(),
    });
  } catch {}
}

type AttentionMeta = {
  bots?: WorkspaceState['bots'];
  chats?: WorkspaceState['chats'];
  onOpen?: (path: string) => void;
};

function pathForItem(item: Attention['items'][number], meta?: AttentionMeta): string {
  const raw = item as Record<string, unknown>;
  if (item.kind === 'escalation' && typeof raw.groupId === 'string' && raw.groupId) {
    return `/g/${encodeURIComponent(raw.groupId)}`;
  }
  const chat = meta?.chats?.find((c) => c.id === item.chatId);
  const botId = chat?.botId;
  if (!botId) return '/';
  const base = `/b/${encodeURIComponent(botId)}/c/${encodeURIComponent(item.chatId)}`;
  if ((item.kind === 'input' || item.kind === 'escalation') && item.target) {
    return `${base}?card=${encodeURIComponent(item.target)}`;
  }
  return base;
}

function describeItem(
  item: Attention['items'][number],
  meta?: AttentionMeta,
): { title: string; body: string } {
  const chat = meta?.chats?.find((c) => c.id === item.chatId);
  const bot = chat ? meta?.bots?.find((b) => b.id === chat.botId) : undefined;
  const title = bot?.name || 'Botroom';
  const raw = item as Record<string, unknown>;
  const explicitBody =
    (typeof raw.body === 'string' && raw.body.trim()) ||
    (typeof raw.crossing === 'string' && raw.crossing.trim()) ||
    '';
  if (explicitBody) return { title, body: explicitBody };
  if (item.kind === 'result') return { title, body: 'A new reply is ready.' };
  if (item.kind === 'failure') return { title, body: 'A task did not finish.' };
  return { title, body: `${title} needs your input.` };
}

export const notifications = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  async enable(currentContext: string | null) {
    if (typeof Notification === 'undefined') {
      set({
        enabled: false,
        status: 'This browser can’t show notifications. The bot list still shows what waits.',
      });
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (currentContext !== context) return;
      const granted = permission === 'granted';
      set({
        enabled: granted,
        status: granted ? ON_STATUS : 'Not turned on. The bot list still shows what waits.',
      });
    } catch {
      set({
        enabled: false,
        status: 'Notifications aren’t available. The bot list still shows what waits.',
      });
    }
  },
  disable() {
    closeAllActive();
    set({ enabled: false, status: 'Off for this page.' });
  },
  setQuiet(quiet: boolean) {
    set({ quiet });
  },
  notifyForAttention(attention: Attention, meta?: AttentionMeta) {
    const firstLoad = context !== attention.context;
    if (firstLoad) {
      const switched = context !== undefined;
      context = attention.context;
      seen = new Set();
      closeAllActive();
      if (switched)
        set({ enabled: false, status: 'Off for this session. Turn them on again to be notified.' });
    }
    const activeKeys = new Set<string>();
    const activeCards: string[] = [];
    const unreadChats = new Set<string>();
    for (const item of attention.items) {
      const key = `${item.chatId}:${item.target}`;
      activeKeys.add(key);
      if (item.kind === 'input' || item.kind === 'escalation') {
        activeCards.push(item.target);
        if (typeof (item as Record<string, unknown>).reply === 'string') {
          activeCards.push((item as Record<string, unknown>).reply as string);
        }
      } else if (item.kind === 'result') {
        unreadChats.add(item.chatId);
      }
    }
    for (const [key, notice] of [...activeNotices.entries()]) {
      if (!activeKeys.has(key)) {
        try {
          notice.close();
        } catch {}
        activeNotices.delete(key);
      }
    }
    void clearStaleServiceWorkerNotifications(activeCards, [...unreadChats], attention.count);

    const freshItems = attention.items.filter(
      (item) =>
        !seen.has(`${item.chatId}:${item.target}`) && !(firstLoad && item.kind === 'result'),
    );
    if (
      freshItems.length > 0 &&
      current.enabled &&
      !current.quiet &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      const first = freshItems[0]!;
      const key = `${first.chatId}:${first.target}`;
      const { title, body } = describeItem(first, meta);
      const targetPath = pathForItem(first, meta);
      try {
        const notice = new Notification(title, {
          body,
          tag: `botroom:${key}`,
        });
        notice.onclick = () => {
          try {
            window.focus();
          } catch {}
          linuxApp()?.showWindow();
          notice.close();
          activeNotices.delete(key);
          meta?.onOpen?.(targetPath);
        };
        activeNotices.set(key, notice);
      } catch {}
    }
    for (const key of activeKeys) seen.add(key);
  },
  reset() {
    closeAllActive();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    current = initial();
    context = undefined;
    seen = new Set();
    for (const listener of listeners) listener();
  },
  context: () => context ?? null,
};

export function useNotifications(): NotificationState {
  return useSyncExternalStore(notifications.subscribe, notifications.get, notifications.get);
}

export function useAttentionNotifications(
  attention: Attention | null | undefined,
  settled: boolean,
  meta?: AttentionMeta,
) {
  useEffect(() => {
    if (settled && attention) notifications.notifyForAttention(attention, meta);
  }, [attention, settled, meta]);
}
