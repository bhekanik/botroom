import { z } from 'zod';
import type { ConnectorCli } from '../../../workers/protocol/connector-clis.ts';
import { MailQuery } from './mxr-read.ts';

export type MailContext = {
  botIds: string[];
  chatId: string;
  taskId: string;
  active: () => boolean;
  signal?: AbortSignal;
  authorizeCurrent?: (connectionId: string, query: string) => void;
  allowIndexedFallback?: boolean;
};
export type MailRoute = { workerId: string; account: string; cli: ConnectorCli };
export type MailWorker = {
  id: string;
  account: string;
  revoked?: unknown;
  online: boolean;
  access: string;
  generalExecution?: boolean;
  botIds: string[];
  capabilities?: string[];
  inventory?: {
    capabilities?: string[];
    connectors?: Partial<Record<string, { accounts: string[] }>>;
  };
};
export type LocalMailRead = (
  route: MailRoute,
  messageId: string,
  context: MailContext,
) => Promise<{ output?: string; problem?: unknown }>;
export type LocalMailSearch = (
  route: MailRoute,
  query: string,
  context: MailContext,
) => Promise<{ output?: string; problem?: unknown }>;

export const Search = z.strictObject({
  accountIds: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(9)
    .refine((ids) => new Set(ids).size === ids.length, 'Choose each mail account once.'),
  query: MailQuery,
  freshness: z.enum(['indexed', 'current']),
});
export const Reference = z.strictObject({
  owner: z.string(),
  accountId: z.string(),
  email: z.email().optional(),
  source: z.enum(['indexed', 'current']),
  binding: z.string(),
  bindingTag: z.string().optional(),
  nativeId: z.string().max(100),
  threadId: z.string().max(100).optional(),
  expiresAt: z.number().int(),
});
export type Matches = {
  messages: { id: string; threadId?: string; subject: string; from: string; date: string }[];
  hasMore: boolean;
};
export const LocalJob = z.object({
  id: z.string(),
  status: z.string(),
  input: z.object({
    kind: z.literal('connector'),
    operation: z.literal('mail_search'),
    cli: z.literal('mxr'),
    workerId: z.string(),
    account: z.email(),
  }),
  result: z.unknown().optional(),
});
export const LocalResult = z.object({
  output: z.string().max(65536),
  exitCode: z.number(),
  truncated: z.boolean().optional(),
});
export const LocalProblem = z.object({ status: z.string(), jobId: z.string().optional() });
export const Read = z.strictObject({
  accountId: z.string().min(1).max(100),
  messageRef: z.string().min(1).max(2048),
});
export const GmailId = z.string().regex(/^[a-f0-9]{1,64}$/i);
export function gmailWebUrl(email: string, nativeId: string, threadId?: string): string {
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${encodeURIComponent(threadId ?? nativeId)}`;
}
export function trimMailGroup<T>(
  input: {
    accountId: string;
    email: string;
    freshness: 'indexed' | 'current';
    messages: T[];
    hasMore: boolean;
    now: number;
  },
  budget: number,
) {
  const group = {
    accountId: input.accountId,
    email: input.email,
    freshness: input.freshness,
    status: 'ok' as const,
    messages: input.messages,
    hasMore: input.hasMore,
    freshnessCheckedAt: input.freshness === 'current' ? input.now : null,
  };
  while (Buffer.byteLength(JSON.stringify(group)) > budget && group.messages.length) {
    group.messages.pop();
    group.hasMore = true;
  }
  return group;
}
const clip = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max) : '';
export function gmailMatches(data: unknown): Matches {
  const find = (value: unknown, depth = 3): unknown[] | null => {
    if (!value || typeof value !== 'object' || depth < 0) return null;
    const messages = (value as Record<string, unknown>).messages;
    if (Array.isArray(messages)) return messages;
    for (const inner of Object.values(value)) {
      const found = find(inner, depth - 1);
      if (found) return found;
    }
    return null;
  };
  const rows = find(data) ?? [],
    token = (value: unknown): boolean =>
      !!value &&
      typeof value === 'object' &&
      Object.entries(value).some(([key, inner]) =>
        key === 'nextPageToken' ? !!inner : token(inner),
      );
  const messages = rows.slice(0, 25).map((raw) => {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
      id: GmailId.parse(row.messageId ?? row.id),
      threadId: GmailId.optional().parse(row.threadId),
      subject: clip(row.subject, 500),
      from: clip(row.sender ?? row.from, 500),
      date: clip(row.messageTimestamp ?? row.date, 100),
    };
  });
  return { messages, hasMore: rows.length > 25 || token(data) };
}
