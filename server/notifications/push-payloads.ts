import { createHash } from 'node:crypto';
import type { NotificationPriority } from './attention-model.ts';
import {
  extractQuestionOptions,
  formatNotificationBody,
  formatNotificationSubtitle,
} from './push-messages.ts';

export type PushPayload = {
  v: 1;
  kind: 'needs-you' | 'result' | 'escalation' | 'test';
  botName: string;
  url: string;
  tag: string;
  asks?: number;
  body?: string;
  subtitle?: string;
  chatId?: string;
  groupId?: string;
  cardId?: string;
  entryId?: string;
  expiresAt?: number;
  priority?: NotificationPriority;
  options?: string[];
  imageUrl?: string;
  timestamp?: number;
  badge?: number;
};

function validTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined;
}

function safeImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 512) return undefined;
  if (/^\/(?!\/)[^\s\\]*$/.test(value)) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function needsYouPayload({
  botName,
  botId,
  chatId,
  target,
  asks = 1,
  body,
  subtitle,
  expiresAt,
  priority,
  options,
  imageUrl,
  timestamp,
  badge,
}: {
  botName: unknown;
  botId: string;
  chatId: string;
  target: string;
  asks?: number;
  body?: unknown;
  subtitle?: unknown;
  expiresAt?: number | null;
  priority?: NotificationPriority;
  options?: readonly unknown[] | null;
  imageUrl?: unknown;
  timestamp?: number | null;
  badge?: number;
}): PushPayload {
  const link = `/b/${encodeURIComponent(botId)}/c/${encodeURIComponent(chatId)}?card=${encodeURIComponent(target)}`;
  const cleanBody = formatNotificationBody(body);
  const cleanSubtitle = formatNotificationSubtitle(subtitle);
  const expiry = validTimestamp(expiresAt);
  const ts = validTimestamp(timestamp);
  const cleanOptions = extractQuestionOptions(options);
  const img = safeImageUrl(imageUrl);
  return {
    v: 1,
    kind: 'needs-you',
    botName: String(botName ?? '').slice(0, 60),
    url: link,
    asks: Math.max(1, Math.trunc(Number(asks)) || 1),
    tag: chatTag(chatId),
    chatId,
    cardId: target,
    ...(cleanBody ? { body: cleanBody } : {}),
    ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
    ...(expiry ? { expiresAt: expiry } : {}),
    ...(priority ? { priority } : {}),
    ...(cleanOptions.length ? { options: cleanOptions } : {}),
    ...(img ? { imageUrl: img } : {}),
    ...(ts ? { timestamp: ts } : {}),
    ...(typeof badge === 'number' && Number.isFinite(badge)
      ? { badge: Math.max(0, Math.trunc(badge)) }
      : {}),
  };
}

export function resultPayload({
  botName,
  botId,
  chatId,
  target = null,
  body,
  entryId,
  priority,
  imageUrl,
  timestamp,
  badge,
}: {
  botName: unknown;
  botId: string;
  chatId: string;
  target?: string | null;
  body?: unknown;
  entryId?: string | null;
  priority?: NotificationPriority;
  imageUrl?: unknown;
  timestamp?: number | null;
  badge?: number;
}): PushPayload {
  const effectiveTarget = target ?? (entryId ? `message-${entryId}` : null);
  const link = `/b/${encodeURIComponent(botId)}/c/${encodeURIComponent(chatId)}${effectiveTarget ? `?card=${encodeURIComponent(effectiveTarget)}` : ''}`;
  const cleanBody = formatNotificationBody(body);
  const ts = validTimestamp(timestamp);
  const img = safeImageUrl(imageUrl);
  return {
    v: 1,
    kind: 'result',
    botName: String(botName ?? '').slice(0, 60),
    url: link,
    tag: chatTag(chatId),
    chatId,
    ...(effectiveTarget ? { cardId: effectiveTarget } : {}),
    ...(entryId ? { entryId } : {}),
    ...(cleanBody ? { body: cleanBody } : {}),
    ...(priority ? { priority } : {}),
    ...(img ? { imageUrl: img } : {}),
    ...(ts ? { timestamp: ts } : {}),
    ...(typeof badge === 'number' && Number.isFinite(badge)
      ? { badge: Math.max(0, Math.trunc(badge)) }
      : {}),
  };
}

export function escalationPayload({
  botName,
  groupId,
  chatId,
  reply,
  asks = 1,
  body,
  subtitle,
  expiresAt,
  priority,
  timestamp,
  badge,
}: {
  botName: unknown;
  groupId: string;
  chatId: string;
  reply: string;
  asks?: number;
  body?: unknown;
  subtitle?: unknown;
  expiresAt?: number | null;
  priority?: NotificationPriority;
  timestamp?: number | null;
  badge?: number;
}): PushPayload {
  const cleanBody = formatNotificationBody(body);
  const cleanSubtitle = formatNotificationSubtitle(subtitle);
  const expiry = validTimestamp(expiresAt);
  const ts = validTimestamp(timestamp);
  return {
    v: 1,
    kind: 'escalation',
    botName: String(botName ?? '').slice(0, 60),
    url: `/g/${encodeURIComponent(groupId)}?card=${encodeURIComponent(reply)}`,
    asks: Math.max(1, Math.trunc(Number(asks)) || 1),
    tag: chatTag(chatId),
    chatId,
    groupId,
    cardId: reply,
    ...(cleanBody ? { body: cleanBody } : {}),
    ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
    ...(expiry ? { expiresAt: expiry } : {}),
    ...(priority ? { priority } : {}),
    ...(ts ? { timestamp: ts } : {}),
    ...(typeof badge === 'number' && Number.isFinite(badge)
      ? { badge: Math.max(0, Math.trunc(badge)) }
      : {}),
  };
}

export const chatTag = (chatId: string) =>
  createHash('sha256').update(`chat:${chatId}`).digest('base64url').slice(0, 32);

export const itemKey = (item: { chatId: string; target: string }) =>
  `${item.chatId}:${item.target}`;

export function deviceLabel(userAgent: string): string {
  const ua = String(userAgent ?? '');
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iPhone or iPad'
    : /Android/.test(ua)
      ? 'Android'
      : /Macintosh/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return browser ? `${os} · ${browser}` : os;
}
