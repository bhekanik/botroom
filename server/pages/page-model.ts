import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { NotFound } from '../access/index.ts';

export type PageVisibility = 'owner' | 'household' | 'network';
export type PageState = 'removed' | 'kept' | 'due' | 'live';
export type PageCommand = keyof typeof PAGE_COMMANDS;
export type PageGrantKind = keyof typeof PAGE_GRANTS;
export type PageRow = {
  id: string;
  botId: string;
  account: string;
  chatId: string;
  title: string;
  visibility: PageVisibility;
  currentVersion: number;
  keep: number;
  expiresAt: number | null;
  created: number;
  updated: number;
  removed: number | null;
  removedReason: string | null;
  fromCall: string | null;
};
export type PageVersionRow = {
  pageId: string;
  version: number;
  entryId: string | null;
  runId: string | null;
  marked: number;
  scriptsOnBy: string | null;
  scriptsOnAt: number | null;
  files: string;
  bytes: number;
  hash: string;
  created: number;
};
export type PageGrantRow = {
  tokenHash: string;
  pageId: string;
  version: number | null;
  account: string | null;
  kind: PageGrantKind;
  expires: number;
};
export type PageAuditRow = {
  id: number;
  at: number;
  account: string;
  botId: string;
  pageId: string;
  version: number | null;
  event: string;
  detail: string | null;
  actor: string;
};
export type StoredPageFile = { path: string; type: string; bytes: number };
export type PageFile = { path: string; type: string; bytes: Buffer };
export type PageSourceFile = { path: string; bytes: Buffer };
type AccountActive = (account: string) => boolean;
export type PagesOptions = {
  db: DatabaseSync;
  directory: string;
  now?: () => number;
  appOrigin?: string;
  pagesHost?: string;
  connectionMode?: string;
  accountActive?: AccountActive;
};
export type PublishInput = {
  account: string;
  botId: string;
  chatId: string;
  runId?: string | null;
  entryId?: string | null;
  marked: boolean;
  title: unknown;
  html?: string;
  markdown?: string;
  files?: PageSourceFile[] | null;
  page?: string;
  keep?: boolean;
  redact?: ((text: string) => string) | null;
  fromCall?: string | null;
};

export const PAGE_LIMITS = Object.freeze({
  titleChars: 120,
  documentBytes: 200 * 1024,
  versionsKept: 20,
  pagesPerBot: 200,
  bytesPerBot: 1024 ** 3,
});
export const EXPIRY_CHOICES = Object.freeze([7, 30, 90]);
export const DEFAULT_EXPIRY_DAYS = 30;
export const VISIBILITIES = Object.freeze(['owner', 'household', 'network']);
export const DAY = 86_400_000;
export const TITLE_KEPT_MS = 30 * DAY;
export const AUDIT_KEPT_MS = 365 * DAY;
export const PAGE_GRANTS = Object.freeze({
  handoff: { ms: 60_000, once: true },
  cookie: { ms: 30 * DAY, once: false },
  content: { ms: 12 * 3600_000, once: false },
});
export const GRANT_MS = Object.freeze(
  Object.fromEntries(Object.entries(PAGE_GRANTS).map(([kind, { ms }]) => [kind, ms])),
) as Readonly<Record<PageGrantKind, number>>;
export const PAGE_ID = /^[a-f0-9]{32}$/;
export const pageHash = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');
export const refusePage = (message: string, status = 400) => new NotFound(message, status);

export const pageId = (value: unknown): string | null =>
  typeof value === 'string' && PAGE_ID.test(value) ? value : null;

export function pageState(
  page: Pick<PageRow, 'removed' | 'keep' | 'expiresAt'>,
  t: number,
): PageState {
  if (page.removed !== null) return 'removed';
  if (page.keep === 1) return 'kept';
  return page.expiresAt !== null && page.expiresAt <= t ? 'due' : 'live';
}

const OPEN_STATES = Object.freeze<PageState[]>(['live', 'kept', 'due']);
export const PAGE_COMMANDS = Object.freeze({
  publish_version: {
    from: OPEN_STATES,
    gone: {
      message: 'That page has gone, so it cannot take a new version. Publish a new page.',
      status: 404,
    },
  },
  keep: { from: OPEN_STATES, gone: { message: 'This page has gone.', status: 410 } },
  set_visibility: { from: OPEN_STATES, gone: { message: 'This page has gone.', status: 410 } },
  set_scripts: { from: OPEN_STATES, gone: { message: 'This page has gone.', status: 410 } },
  delete: { from: OPEN_STATES, gone: { message: 'This page has gone.', status: 410 } },
  expire: {
    from: Object.freeze<PageState[]>(['due']),
    gone: { message: 'This page is not due to expire.', status: 409 },
  },
});
export function pageCommandRefusal(
  command: PageCommand,
  page: Pick<PageRow, 'removed' | 'keep' | 'expiresAt'>,
  t: number,
): NotFound | null {
  const rule = PAGE_COMMANDS[command];
  return rule.from.includes(pageState(page, t))
    ? null
    : refusePage(rule.gone.message, rule.gone.status);
}

export const pageMayOpen = (
  page: Pick<PageRow, 'visibility' | 'account'>,
  account: string | null,
  accountActive: AccountActive,
): boolean =>
  page.visibility === 'network' ||
  (account !== null &&
    accountActive(account) &&
    (page.account === account || page.visibility === 'household'));

export function grantOpens(
  grant: Pick<PageGrantRow, 'expires' | 'account'>,
  page: Pick<PageRow, 'removed' | 'visibility' | 'account'>,
  { t, accountActive }: { t: number; accountActive: AccountActive },
): boolean {
  if (grant.expires <= t || page.removed !== null) return false;
  return grant.account === null
    ? page.visibility === 'network'
    : pageMayOpen(page, grant.account, accountActive);
}
