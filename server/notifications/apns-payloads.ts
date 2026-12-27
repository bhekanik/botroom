import { createHash } from 'node:crypto';
import apn from '@parse/node-apn';
import type { Notification } from '@parse/node-apn';
import type { NotificationPriority } from './attention-model.ts';
import {
  extractQuestionOptions,
  formatNotificationBody,
  formatNotificationSubtitle,
} from './push-messages.ts';

export type ApnsInput = {
  kind: string;
  asks?: number;
  botName?: string;
  botId?: string;
  chatId?: string;
  groupId?: string;
  cardId?: string | null;
  entryId?: string | null;
  tag?: string;
  url?: string;
  body?: string;
  subtitle?: string;
  expiresAt?: number;
  priority?: NotificationPriority;
  options?: string[];
  imageUrl?: string;
  clearedTags?: string[];
  clearedCardIds?: string[];
  clearedChatIds?: string[];
};

export type VoipInput = {
  callId: string;
  botName: string;
  expiresAt: number;
  ringReceipt?: string;
};

export type LiveActivityPhase = 'working' | 'needsYou' | 'done' | 'failed';
export type LiveActivityContent = {
  phase: LiveActivityPhase;
  statusText: string;
  startedAt: number;
  staleAt?: number;
  dismissAt?: number;
};

const APPLE_EPOCH_SECONDS = 978_307_200;

type ApnsNotification = Notification & {
  category: string;
  interruptionLevel: string;
  aps: Record<string, unknown>;
};

const hash = (value: string) => createHash('sha256').update(value).digest('base64url').slice(0, 22);

function apnsCategory(input: ApnsInput, needs: boolean, asks: number): string {
  if (input.kind === 'test') return 'open';
  if (input.kind === 'result') return 'reply';
  if (input.kind === 'escalation') return 'reply';
  if (!needs || asks !== 1) return 'open';
  const cardId = input.cardId ?? '';
  if (/^approval-/.test(cardId)) return 'approval';
  if (/^policy-/.test(cardId)) return 'policy';
  if (/^setting-/.test(cardId)) return 'setting';
  if (/^intent-/.test(cardId)) return 'question';
  return 'open';
}

function apnsPriority(input: ApnsInput): {
  level: 'time-sensitive' | 'active' | 'passive';
  relevance: number;
  sound?: string;
} {
  if (input.kind === 'test') return { level: 'active', relevance: 0.5, sound: 'default' };
  if (input.priority === 'passive') return { level: 'passive', relevance: 0.25 };
  if (input.priority === 'urgent') {
    return { level: 'time-sensitive', relevance: 1.0, sound: 'default' };
  }
  return { level: 'active', relevance: 0.65, sound: 'default' };
}

export function apnsNotification(
  input: ApnsInput,
  { badge = 0, topic, now = Date.now() }: { badge?: number; topic?: string; now?: number } = {},
): Notification {
  const notification = new apn.Notification() as ApnsNotification;
  notification.topic = topic as string;
  const defaultExpiry = Math.floor(now / 1000) + 3600;
  const itemExpiry =
    typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt) && input.expiresAt > 0
      ? Math.max(Math.floor(now / 1000), Math.floor(input.expiresAt / 1000))
      : null;
  notification.expiry = itemExpiry ? Math.min(defaultExpiry, itemExpiry) : defaultExpiry;
  if (input.kind !== 'release') notification.badge = Math.max(0, Math.trunc(badge));
  if (input.kind === 'clear') {
    notification.pushType = 'background';
    notification.priority = 5;
    notification.contentAvailable = true;
    notification.collapseId = 'clear';
    notification.payload = {
      v: 1,
      kind: 'clear',
      ...(input.clearedTags?.length ? { clearedTags: input.clearedTags.slice(0, 50) } : {}),
      ...(input.clearedCardIds?.length
        ? { clearedCardIds: input.clearedCardIds.slice(0, 50) }
        : {}),
      ...(input.clearedChatIds?.length
        ? { clearedChatIds: input.clearedChatIds.slice(0, 50) }
        : {}),
    };
    return notification;
  }
  notification.pushType = 'alert';
  notification.priority = input.kind === 'badge' ? 5 : 10;
  if (input.kind === 'badge') {
    notification.collapseId = 'badge';
    return notification;
  }
  if (input.kind === 'release') {
    notification.alert = { title: 'Botroom release', body: input.body ?? '' };
    notification.category = 'open';
    notification.threadId = 'release';
    notification.interruptionLevel = 'active';
    notification.sound = 'default';
    notification.collapseId = `release:${hash(input.tag ?? '')}`;
    notification.payload = { v: 1, kind: 'release', tag: input.tag, url: input.url };
    return notification;
  }
  if (!['input', 'escalation', 'result', 'test'].includes(input.kind))
    throw new Error('Unsupported APNs kind.');
  const test = input.kind === 'test';
  const needs = input.kind === 'input' || input.kind === 'escalation';
  const asks = Math.min(99, Math.max(1, Math.trunc(input.asks as number) || 1));
  const botName = String(input.botName ?? '').slice(0, 60);
  const botId = String(input.botId ?? '');
  const cleanBody = test ? undefined : formatNotificationBody(input.body);
  const rawSubtitle = test ? undefined : formatNotificationSubtitle(input.subtitle);
  const subtitle =
    needs && asks > 1
      ? rawSubtitle
        ? `${rawSubtitle} · ${asks} asks`
        : `${asks} asks waiting`
      : rawSubtitle;
  const fallbackBody = needs
    ? asks > 1
      ? `Needs you · ${asks} asks`
      : 'Needs you'
    : 'A reply is waiting';
  notification.alert = {
    title: test ? 'Botroom' : botName,
    ...(subtitle ? { subtitle } : {}),
    body: test ? 'Notifications are on for this device.' : (cleanBody ?? fallbackBody),
  };
  const category = apnsCategory(input, needs, asks);
  const prio = apnsPriority(input);
  const options = test ? [] : extractQuestionOptions(input.options);
  const imageUrl =
    !test && typeof input.imageUrl === 'string' && /^https:\/\//.test(input.imageUrl)
      ? input.imageUrl.slice(0, 512)
      : undefined;
  notification.category = category;
  notification.threadId =
    input.kind === 'escalation' && input.groupId
      ? `group:${hash(input.groupId)}`
      : input.chatId
        ? `chat:${hash(input.chatId)}`
        : `bot:${hash(botId)}`;
  notification.mutableContent = true;
  if (!test && input.chatId && !input.groupId) notification.contentAvailable = true;
  notification.interruptionLevel = prio.level;
  if (prio.sound) notification.sound = prio.sound;
  notification.aps['relevance-score'] = prio.relevance;
  if (botId) notification.aps['filter-criteria'] = `bot:${botId}`;
  const targetContentId =
    input.kind === 'escalation' && input.groupId
      ? `group:${input.groupId}`
      : input.chatId
        ? `chat:${input.chatId}`
        : botId
          ? `bot:${botId}`
          : undefined;
  if (targetContentId) notification.aps['target-content-id'] = targetContentId;
  const collapseTarget =
    needs && input.cardId
      ? `card:${hash(input.cardId)}`
      : input.chatId
        ? `${input.kind}:${hash(input.chatId)}`
        : `${input.kind}:${hash(botId)}`;
  notification.collapseId = collapseTarget;
  notification.payload = {
    v: 1,
    kind: input.kind,
    botId,
    botName,
    tag: input.tag,
    url: input.url,
    ...(input.chatId ? { chatId: input.chatId } : {}),
    ...(input.groupId ? { groupId: input.groupId } : {}),
    ...(input.cardId ? { cardId: input.cardId } : {}),
    ...(input.entryId ? { entryId: input.entryId } : {}),
    ...(cleanBody ? { body: cleanBody } : {}),
    ...(itemExpiry ? { expiresAt: Math.trunc(input.expiresAt!) } : {}),
    ...(options.length ? { options } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
  return notification;
}

export function voipNotification(input: VoipInput, { topic }: { topic: string }): Notification {
  const notification = new apn.Notification();
  notification.topic = topic.endsWith('.voip') ? topic : `${topic}.voip`;
  notification.pushType = 'voip';
  notification.priority = 10;
  notification.expiry = 0;
  notification.payload = {
    v: 1,
    callId: input.callId,
    botName: String(input.botName ?? '').slice(0, 60),
    expiresAt: Math.trunc(input.expiresAt),
    ...(input.ringReceipt ? { ringReceipt: input.ringReceipt } : {}),
  };
  return notification;
}

export function liveActivityNotification(
  content: LiveActivityContent,
  { topic, now = Date.now() }: { topic: string; now?: number },
): Notification {
  const seconds = (at: number) => Math.floor(at / 1000);
  const ended = content.phase !== 'working';
  const notification = new apn.Notification();
  notification.topic = `${topic}.push-type.liveactivity`;
  notification.pushType = 'liveactivity';
  notification.priority = ended ? 10 : 5;
  notification.expiry = seconds(now) + 3600;
  notification.rawPayload = {
    aps: {
      timestamp: seconds(now),
      event: ended ? 'end' : 'update',
      'content-state': {
        phase: content.phase,
        statusText: content.statusText.slice(0, 120),
        startedAt: content.startedAt / 1000 - APPLE_EPOCH_SECONDS,
      },
      ...(content.staleAt === undefined ? {} : { 'stale-date': seconds(content.staleAt) }),
      ...(content.dismissAt === undefined ? {} : { 'dismissal-date': seconds(content.dismissAt) }),
    },
  };
  return notification;
}
