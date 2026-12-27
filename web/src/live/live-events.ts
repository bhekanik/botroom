import {
  parseChatStatus,
  parseInvalidation,
} from '../../../contracts/generated/client.generated.mjs';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import { patchBotActivity, recordActivity } from './activity-patches';
import { applyChatPatch, resetChatPatches } from './chat-patches';
import { applyProgressPatch, resetProgressPatches } from './progress-patches';
import { catchUpHeldChats, catchUpWhenQuiet } from './held-chats';
import { ActivitySchema, patchState, stateKey, type WorkspaceState } from '@/data';
import { needFullSnapshot, syncTranscript } from '@/transcript';

export const LIVE_EVENT_TYPES = [
  'bot.activity',
  'bot.roster.changed',
  'group.updated',
  'chat.updated',
  'transcript.appended',
  'transcript.live',
  'progress',
  'cards.changed',
  'attention.changed',
  'jobs.changed',
  'workers.changed',
  'dream.changed',
  'settings.changed',
  'reset',
] as const;
export type LiveEventType = (typeof LIVE_EVENT_TYPES)[number];

const ALL_STATE: QueryKey = ['state'];

function payload(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return {};
  try {
    const value = parseInvalidation(JSON.parse(raw));
    return { ...value.resources, ...value.data, cursor: Number(value.cursor) };
  } catch {
    return {};
  }
}
const idOf = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

export function applyLiveEvent(client: QueryClient, type: LiveEventType, raw: unknown) {
  const data = payload(raw);
  const chatId = idOf(data.chatId);
  switch (type) {
    case 'bot.activity': {
      const botId = idOf(data.botId);
      const parsed = ActivitySchema.safeParse(data.activity);
      if (!botId || !parsed.success) return;
      recordActivity(botId, parsed.data);
      for (const query of client.getQueryCache().findAll({ queryKey: ALL_STATE }))
        patchState(client, query, (state) => patchBotActivity(state, botId, parsed.data));
      return;
    }
    case 'progress': {
      if (!chatId) return;
      const tool = typeof data.tool === 'string' && data.tool ? data.tool : null;
      const next = tool ? { tool } : null;
      const cursor =
        typeof data.cursor === 'number' && Number.isSafeInteger(data.cursor) ? data.cursor : null;
      applyProgressPatch(client, chatId, next, cursor);
      return;
    }
    case 'transcript.appended':
    case 'transcript.live':
      if (chatId) followTranscript(client, chatId, type === 'transcript.appended');
      else refetch(client, ALL_STATE);
      if (!chatId || !isKnownDeskChat(client, chatId)) refetch(client, ['group']);
      if (type === 'transcript.appended') refetch(client, ['user-requests']);
      return;
    case 'cards.changed':
    case 'jobs.changed': {
      const oneChat = type === 'cards.changed' ? chatId : null;
      refetch(client, oneChat ? stateKey(oneChat) : ALL_STATE, !!oneChat);
      if (oneChat) catchUpWhenQuiet(client, oneChat);
      refetch(client, ['group']);
      refetch(client, ['bot-webhooks']);
      refetch(client, ['webhook-deliveries']);
      if (type === 'cards.changed') refetch(client, ['user-requests']);
      return;
    }
    case 'group.updated': {
      const groupId = idOf(data.groupId);
      refetch(client, ALL_STATE);
      refetch(client, groupId ? ['group', groupId] : ['group']);
      refetch(
        client,
        groupId ? ['message-interactions', `group:${groupId}`] : ['message-interactions'],
      );
      return;
    }
    case 'chat.updated': {
      refetch(client, chatId ? ['message-interactions', chatId] : ['message-interactions']);
      const status = parseChatStatus(data.chat);
      const cursor = data.cursor;
      const patched =
        !!status &&
        status.id === chatId &&
        typeof cursor === 'number' &&
        Number.isSafeInteger(cursor) &&
        applyChatPatch(client, status, cursor);
      if (!patched) void refetchSoon(client);
      return;
    }
    case 'attention.changed':
      if (!ownReceipt(data.read)) void refetchSoon(client);
      return;
    case 'workers.changed':
      void refetchSoon(client);
      refetch(client, ['workers']);
      return;
    case 'dream.changed': {
      void refetchSoon(client);
      const botId = idOf(data.botId);
      if (botId) refetch(client, ['bot', botId]);
      return;
    }
    case 'bot.roster.changed':
      void refetchSoon(client);
      return;
    case 'settings.changed':
      void refetchSoon(client);
      refetch(client, ['settings']);
      refetch(client, ['bot-webhooks']);
      refetch(client, ['doctor']);
      refetch(client, ['whatsapp']);
      return;
    case 'reset':
      resetChatPatches();
      resetProgressPatches();
      for (const query of client.getQueryCache().findAll({ queryKey: ALL_STATE }))
        if (typeof query.queryKey[1] === 'string') needFullSnapshot(query.queryKey[1]);
      void client.invalidateQueries().then(() => catchUpHeldChats(client));
      return;
  }
}

function isKnownDeskChat(client: QueryClient, chatId: string): boolean {
  for (const query of client.getQueryCache().findAll({ queryKey: ALL_STATE })) {
    const state = query.state.data as WorkspaceState | undefined;
    const chat = state?.chats?.find((c) => c.id === chatId);
    if (chat) return !chat.groupId;
  }
  return false;
}

function followTranscript(client: QueryClient, chatId: string, immediate = false) {
  const query = client
    .getQueryCache()
    .find<WorkspaceState>({ queryKey: stateKey(chatId), exact: true });
  if (!query) return;
  if (!query.isActive() || !query.state.data?.view) {
    refetch(client, stateKey(chatId), true);
    if (!immediate || query.isActive()) return;
    catchUpWhenQuiet(client, chatId);
    if (query.state.data?.view) void syncTranscript(client, chatId);
    return;
  }
  void syncTranscript(client, chatId, { immediate });
}

const ECHO_MS = 5_000;
const echoes = new Map<string, ReturnType<typeof setTimeout>>();
const echoKey = (ids: readonly unknown[]) =>
  ids
    .map(Number)
    .sort((a, b) => a - b)
    .join(',');

export function expectReceiptEcho(ids: readonly number[]): () => void {
  const key = echoKey(ids);
  clearTimeout(echoes.get(key));
  echoes.set(
    key,
    setTimeout(() => echoes.delete(key), ECHO_MS),
  );
  return () => {
    clearTimeout(echoes.get(key));
    echoes.delete(key);
  };
}

function ownReceipt(read: unknown): boolean {
  if (!Array.isArray(read) || !read.length) return false;
  const key = echoKey(read);
  if (!echoes.has(key)) return false;
  clearTimeout(echoes.get(key));
  echoes.delete(key);
  return true;
}

const SOON_MS = 60;
let soon: ReturnType<typeof setTimeout> | undefined;
let waiting: (() => void)[] = [];
export function refetchSoon(client: QueryClient, wait = SOON_MS): Promise<void> {
  clearTimeout(soon);
  return new Promise((resolve) => {
    waiting.push(resolve);
    soon = setTimeout(() => {
      const done = waiting;
      waiting = [];
      void Promise.all(refetching(client, ALL_STATE, false)).finally(() => {
        for (const resolve of done) resolve();
      });
    }, wait);
  });
}

function refetch(client: QueryClient, queryKey: QueryKey, exact = false): void {
  void Promise.all(refetching(client, queryKey, exact));
}

function refetching(client: QueryClient, queryKey: QueryKey, exact: boolean): Promise<void>[] {
  const pending: Promise<void>[] = [];
  for (const query of client.getQueryCache().findAll({ queryKey, exact })) {
    if (!query.isActive()) {
      void client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' });
      continue;
    }
    if (query.state.fetchStatus === 'fetching') {
      pending.push(followUp(client, query));
      continue;
    }
    pending.push(client.invalidateQueries({ queryKey: query.queryKey, exact: true }));
  }
  return pending;
}

const followUps = new Map<string, Promise<void>>();
function followUp(client: QueryClient, query: Query): Promise<void> {
  const known = followUps.get(query.queryHash);
  if (known) return known;
  const next = new Promise<void>((resolve) => {
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (
        event.query !== query ||
        (event.type !== 'removed' && query.state.fetchStatus === 'fetching')
      )
        return;
      unsubscribe();
      followUps.delete(query.queryHash);
      if (event.type === 'removed') resolve();
      else
        void client.invalidateQueries({ queryKey: query.queryKey, exact: true }).finally(resolve);
    });
  });
  followUps.set(query.queryHash, next);
  return next;
}
