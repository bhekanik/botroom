import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import { GoogleServices, type GmailSendEdit } from '../../../contracts/index.ts';
import { APPS, type AppId } from './catalog.ts';
import type { AppBroker } from './composio.ts';
import type { Connection, ReconnectPlace } from './reconnect-requests.ts';

import { GoogleAccessList } from './google-account.ts';
import type { ResolvedInlineImage } from './gmail-inline-images.ts';
export type Context = {
  botIds: string[];
  chatId: string;
  active?: () => boolean;
  signal?: AbortSignal;
};
export type WriteContext = Context & {
  taskId: string;
  rootRunId: string;
  deadline: number;
  trust: Record<string, unknown>;
  botId?: string;
  botName?: string;
};
export type WriteRequest = {
  name: string;
  args: Record<string, unknown>;
  review: { words: string; title: string; reason: string; destination: string };
};
export type WriteDecision = {
  decision: string;
  cardId?: string;
  reason?: string;
  spent?: boolean;
  emailEdit?: z.infer<typeof GmailSendEdit>;
} | null;
export type WriteOutcome = 'done' | 'failed' | 'needs_review';
export type MailFallbackAccount = {
  email: string;
  label: string;
  workerId: string;
  computer: string;
};
export type MailSendFallback = {
  accounts: (owner: string, context: Context) => MailFallbackAccount[];
  send: (
    owner: string,
    target: MailFallbackAccount,
    change: Record<string, unknown>,
    context: WriteContext,
    options: { cardId: string; draft: boolean; inlineImages?: readonly ResolvedInlineImage[] },
  ) => Promise<unknown>;
};
export type Options = {
  db: DatabaseSync;
  key: string;
  broker: AppBroker | null;
  assertPrivate: (owner: string, context: Context) => void;
  lock: <T>(key: string, work: () => Promise<T>) => Promise<T>;
  allowance?: number;
  authorizeWrite?: (owner: string, request: WriteRequest, context: WriteContext) => WriteDecision;
  onWriteOutcome?: (cardId: string, outcome: WriteOutcome) => void;
  mailSendFallback?: MailSendFallback;
  place?: ReconnectPlace;
  changed?: () => void;
  onReconnected?: (connection: Connection) => void;
  publicOrigin?: string;
  clock?: () => number;
};
export const WriteRow = z.object({
  cardId: z.string(),
  owner: z.string(),
  tool: z.string(),
  status: z.enum(['sending', 'done', 'failed', 'needs_review']),
  result: z.string().nullable(),
});
export const Row = z.object({
  id: z.string(),
  owner: z.string(),
  toolkit: z.enum(APPS.map((a) => a.id) as [AppId, ...AppId[]]),
  remote: z.string(),
  identity: z.string().nullable(),
  label: z.string(),
  state: z.enum(['pending', 'ready', 'needs_reconnect', 'removing', 'superseded']),
  pendingRemote: z.string().nullable(),
  linkExpiresAt: z.number().nullable(),
  googleAccess: z
    .string()
    .nullable()
    .transform((value) => GoogleAccessList.parse(value ? value.split(',') : [])),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  pendingGoogleServices: z
    .string()
    .nullable()
    .transform((value) => (value ? GoogleServices.parse(value.split(',')) : undefined)),
});
export type Row = z.infer<typeof Row>;
export type GoogleAccess = Row['googleAccess'][number];
export type Changes = Partial<
  Omit<
    Row,
    | 'id'
    | 'owner'
    | 'toolkit'
    | 'createdAt'
    | 'updatedAt'
    | 'googleAccess'
    | 'pendingGoogleServices'
  > & {
    googleAccess: string;
    pendingGoogleServices: string | null;
  }
>;
export type ConnectionState = Row['state'];
export type ConnectionEvent =
  | 'ready'
  | 'needs_reconnect'
  | 'remove'
  | 'removed'
  | 'abandon'
  | 'supersede';
export const CONNECTION_EDGES: Readonly<
  Record<ConnectionState, Readonly<Partial<Record<ConnectionEvent, ConnectionState | 'gone'>>>>
> = Object.freeze({
  pending: Object.freeze({
    ready: 'ready',
    supersede: 'superseded',
    remove: 'removing',
    abandon: 'gone',
  }),
  ready: Object.freeze({
    ready: 'ready',
    supersede: 'superseded',
    needs_reconnect: 'needs_reconnect',
    remove: 'removing',
  }),
  needs_reconnect: Object.freeze({
    ready: 'ready',
    supersede: 'superseded',
    needs_reconnect: 'needs_reconnect',
    remove: 'removing',
  }),
  superseded: Object.freeze({ remove: 'removing' }),
  removing: Object.freeze({ remove: 'removing', removed: 'gone' }),
});
export type WriteStatus = 'sending' | WriteOutcome;
export const APP_WRITE_EDGES: Readonly<
  Record<WriteStatus, Readonly<Partial<Record<WriteOutcome, WriteOutcome>>>>
> = Object.freeze({
  sending: Object.freeze({ done: 'done', failed: 'failed', needs_review: 'needs_review' }),
  done: Object.freeze({}),
  failed: Object.freeze({}),
  needs_review: Object.freeze({}),
});
export const failure = (reason: string, message: string) =>
  new ApplicationFailure('operation_denied', message, 'not_accepted', reason);
export const settings = 'Settings → Tools → App connections';
export const AT_CAP =
  'App connections have reached this month’s limit, so nothing was read or sent. They work again next month.';
