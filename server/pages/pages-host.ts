import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pageId } from './pages.ts';
import type { PageRow, PageVersionRow, Pages } from './pages.ts';
import { withReporter } from './pages-rewrite.ts';
import { readFont } from './pages-fonts.ts';
import { isPageText } from '../../workers/protocol/pages-files.ts';
import {
  HANDOFF_CSP,
  NOTICE_CSP,
  SHELL_HEADERS,
  handoffDocument,
  loadShell,
  noticeDocument,
  shellDocument,
} from './pages-shell.ts';
import type { BuiltShell } from './pages-shell.ts';

type PageMode = 'host' | 'path';
type Viewer = { open: boolean; account: string | null; manage: boolean };
type StatusError = { status: number; message: string };
type Headers = Record<string, string | number>;
export type PagesHostOptions = {
  pages: Pages;
  pagesHost?: string;
  appOrigin?: string;
  botName?: (botId: string) => string;
  botFace?: (botId: string) => unknown;
  timezone?: () => string;
  now?: () => number;
  shell?: BuiltShell;
};
export type PageRequest = {
  id: string | null;
  path: string;
  query: URLSearchParams;
  mode?: PageMode;
  account?: string | null;
};

const COOKIE = 'botroom_page';
const COOKIE_MS = 30 * 86_400_000;
const PERMISSIONS =
  'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), clipboard-write=()';
const COMMON = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
  'X-DNS-Prefetch-Control': 'off',
  'Permissions-Policy': PERMISSIONS,
});
const MAX_BODY = 4096;

export function contentPolicy({ scripts, own }: { scripts: boolean; own: boolean }): string {
  const self = own ? "'self' " : '';
  return [
    `default-src 'none'`,
    `script-src ${scripts ? `${self}'unsafe-inline'` : "'none'"}`,
    `style-src ${self}'unsafe-inline'`,
    `img-src ${self}data: blob:`,
    `font-src ${self}data:`,
    `media-src ${self}data: blob:`,
    `connect-src 'none'`,
    `form-action 'none'`,
    `base-uri 'none'`,
    `object-src 'none'`,
    `frame-src 'none'`,
    `worker-src 'none'`,
    `frame-ancestors 'self'`,
    scripts ? 'sandbox allow-scripts' : 'sandbox',
  ].join('; ');
}

const cookieOf = (header: unknown): string | null => {
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return null;
};

export function createPagesHost({
  pages,
  pagesHost = '',
  appOrigin = '',
  botName = () => 'A bot',
  botFace = () => null,
  timezone = () => 'UTC',
  now = Date.now,
  shell: built = loadShell(),
}: PagesHostOptions) {
  const secure = appOrigin.startsWith('https:');
  const host = String(pagesHost).toLowerCase();

  function owns(hostHeader: unknown): { id: string | null } | null {
    if (!host) return null;
    const name = String(hostHeader ?? '')
      .toLowerCase()
      .replace(/\.$/, '');
    if (name === host) return { id: null };
    return name.endsWith(`.${host}`) ? { id: pageId(name.slice(0, -host.length - 1)) } : null;
  }

  const send = (
    res: ServerResponse,
    status: number,
    headers: Headers,
    body: string | Buffer = '',
  ) => {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
    res.writeHead(status, { ...COMMON, 'Content-Length': bytes.length, ...headers });
    res.end(res.req?.method === 'HEAD' ? undefined : bytes);
  };
  const missing = (res: ServerResponse) =>
    send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not found.');
  const json = (res: ServerResponse, status: number, value: unknown) =>
    send(res, status, { 'Content-Type': 'application/json' }, JSON.stringify(value));
  const notice = (res: ServerResponse, status: number, message: string) =>
    send(
      res,
      status,
      {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': NOTICE_CSP,
        'X-Frame-Options': 'DENY',
      },
      noticeDocument(message),
    );
  const dateOf = (ms: number) => {
    const when = new Date(ms),
      year = new Date(now()).getUTCFullYear() === when.getUTCFullYear();
    try {
      return new Intl.DateTimeFormat(undefined, {
        day: 'numeric',
        month: 'long',
        ...(year ? {} : { year: 'numeric' }),
        timeZone: timezone(),
      }).format(when);
    } catch {
      return new Intl.DateTimeFormat(undefined, {
        day: 'numeric',
        month: 'long',
        ...(year ? {} : { year: 'numeric' }),
        timeZone: 'UTC',
      }).format(when);
    }
  };
  const gone = (res: ServerResponse, page: PageRow) =>
    notice(
      res,
      410,
      page.removedReason === 'expired'
        ? `This page expired on ${dateOf((page.expiresAt ?? page.removed) as number)}.`
        : 'This page was deleted.',
    );

  const viewerOf = (
    req: IncomingMessage,
    page: PageRow,
    mode: PageMode,
    account: string | null,
  ): Viewer => {
    const who =
      mode === 'path'
        ? account !== null && pages.mayOpen(page, account)
          ? account
          : null
        : pages.cookieAccount(cookieOf(req.headers.cookie), page);
    if (who !== null) return { open: true, account: who, manage: pages.mayManage(page, who) };
    return page.visibility === 'network'
      ? { open: true, account: null, manage: false }
      : { open: false, account: null, manage: false };
  };

  function fromShell(req: IncomingMessage, { write }: { write: boolean }): boolean {
    const site = req.headers['sec-fetch-site'],
      dest = req.headers['sec-fetch-dest'];
    if (site !== undefined && site !== 'same-origin' && !(site === 'none' && !write)) return false;
    if (dest !== undefined && ['iframe', 'frame', 'embed', 'object'].includes(dest)) return false;
    if (!write) return true;
    const origin = req.headers.origin;
    return (
      typeof origin === 'string' &&
      (origin === `https://${req.headers.host}` || origin === `http://${req.headers.host}`) &&
      (String(req.headers['content-type'] ?? '').split(';')[0] as string).trim() ===
        'application/json'
    );
  }
  async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return null;
      chunks.push(chunk);
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  const slug = (title: string) =>
    String(title)
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'page';
  const asVersion = (query: URLSearchParams, page: PageRow): number | null => {
    const raw = query.get('v');
    const n = raw === null ? page.currentVersion : /^\d{1,6}$/.test(raw) ? Number(raw) : NaN;
    return Number.isInteger(n) ? n : null;
  };

  async function owner(
    req: IncomingMessage,
    res: ServerResponse,
    page: PageRow,
    viewer: Viewer,
    path: string,
    query: URLSearchParams,
  ) {
    const route = path.slice('/_a/'.length);
    const write = req.method === 'POST';
    if (!viewer.open) return json(res, 401, { error: 'Open the page again to sign in.' });
    if (!viewer.manage)
      return json(res, 403, { error: 'Only the person this page belongs to can do this.' });
    if (!fromShell(req, { write }))
      return json(res, 403, { error: 'This must be done from the page’s own bar.' });
    const account = viewer.account as string;
    try {
      if (!write && route === 'versions')
        return json(res, 200, { versions: pages.versions(page.id), current: page.currentVersion });
      if (!write && (route === 'source' || route === 'download')) {
        const version = asVersion(query, page);
        const file = version === null ? null : await pages.readFile(page.id, version, 'index.html');
        if (!file) return json(res, 404, { error: 'That version is not on this page.' });
        const download = route === 'download';
        return send(
          res,
          200,
          {
            'Content-Type': download ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': download
              ? `attachment; filename="${slug(page.title)}-v${version}.html"`
              : 'inline',
          },
          file.bytes,
        );
      }
      if (write) {
        const body = await readJson(req);
        if (!body) return json(res, 400, { error: 'Send a small JSON body.' });
        if (route === 'visibility')
          return json(res, 200, pages.setVisibility(account, page.id, body.visibility));
        if (route === 'keep' && typeof body.keep === 'boolean')
          return json(res, 200, pages.setKeep(account, page.id, body.keep));
        if (route === 'scripts' && typeof body.on === 'boolean')
          return json(
            res,
            200,
            pages.setScripts(account, page.id, body.version as number, body.on),
          );
        if (route === 'delete') return json(res, 200, await pages.delete(account, page.id));
      }
    } catch (error) {
      if (typeof (error as StatusError | null)?.status === 'number')
        return json(res, (error as StatusError).status, { error: (error as StatusError).message });
      throw error;
    }
    return missing(res);
  }

  function shell(
    req: IncomingMessage,
    res: ServerResponse,
    page: PageRow,
    viewer: Viewer,
    query: URLSearchParams,
    prefix: string,
    mode: PageMode,
  ) {
    const own = viewer.manage;
    const asked = query.get('v');
    const version = own && asked !== null ? asVersion(query, page) : page.currentVersion;
    const record = version === null ? null : pages.versionRow(page.id, version);
    if (!record) return notice(res, 404, 'That version is not on this page.');
    const scriptsOff = !pages.scriptsOn(record);
    const manageUrl =
      !own && appOrigin && mode === 'host' ? `${appOrigin}/api/pages/open?page=${page.id}` : null;
    if (built.template === null)
      return notice(
        res,
        503,
        'Botroom’s page bar is not built here. Run npm run build in web/ and restart.',
      );
    const token = pages.mintContent(page, version as number, viewer.account);
    const data = {
      id: page.id,
      prefix,
      title: page.title,
      botName: botName(page.botId),
      botFace: botFace(page.botId),
      version,
      pinned: own && asked !== null,
      scriptsOff,
      marked: record.marked === 1,
      keep: page.keep === 1,
      expiresAt: page.keep === 1 ? null : page.expiresAt,
      expiresText: page.keep === 1 || page.expiresAt === null ? null : dateOf(page.expiresAt),
      visibility: page.visibility,
      canManage: own,
      manageUrl,
      networkAllowed: pages.networkAllowed,
      versions: own
        ? pages.versions(page.id).map(({ version: n, current: isCurrent, created }) => ({
            version: n,
            current: isCurrent,
            created,
          }))
        : [],
      tokenExpires: now() + 12 * 3600_000,
      frame: `${prefix}/_c/${token}/index.html`,
    };
    return send(
      res,
      200,
      { 'Content-Type': 'text/html; charset=utf-8', ...SHELL_HEADERS },
      shellDocument(built.template, data),
    );
  }

  async function content(req: IncomingMessage, res: ServerResponse, page: PageRow, path: string) {
    const match = /^\/_c\/([A-Za-z0-9_-]{20,100})(\/.*)?$/.exec(path);
    const grant = match ? pages.contentGrant(match[1]) : null;
    if (!grant || grant.page.id !== page.id) return missing(res);
    let rest: string;
    try {
      rest = decodeURIComponent(((match as RegExpExecArray)[2] ?? '/').slice(1)) || 'index.html';
    } catch {
      return missing(res);
    }
    const record = pages.versionRow(page.id, grant.version);
    const file = record ? await pages.readFile(page.id, grant.version, rest) : null;
    if (!file) return missing(res);
    const scripts = pages.scriptsOn(record as PageVersionRow);
    const body =
      file.type === 'text/html' && scripts
        ? Buffer.from(withReporter(file.bytes.toString('utf8')))
        : file.bytes;
    return send(
      res,
      200,
      {
        'Content-Type': isPageText(file.type) ? `${file.type}; charset=utf-8` : file.type,
        'Content-Security-Policy': contentPolicy({ scripts, own: Boolean(host) }),
        'Access-Control-Allow-Origin': '*',
      },
      body,
    );
  }

  async function serve(
    req: IncomingMessage,
    res: ServerResponse,
    { id, path, query, mode = 'host', account = null }: PageRequest,
  ) {
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      !(req.method === 'POST' && path.startsWith('/_a/'))
    )
      return missing(res);
    const prefix = mode === 'path' ? `/p/${id}` : '';
    if (id === null) return missing(res);
    if (mode === 'host' && path.startsWith('/_f/')) {
      const font = pages.row(id) ? await readFont(path.slice('/_f/'.length)) : null;
      if (!font) return missing(res);
      return send(
        res,
        200,
        {
          'Content-Type': 'font/woff2',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
        font,
      );
    }
    if (path.startsWith('/_s/')) {
      const file = pages.row(id) ? built.files.get(path.slice('/_s/'.length)) : null;
      return file
        ? send(
            res,
            200,
            { 'Content-Type': file.type, 'Cache-Control': 'public, max-age=31536000, immutable' },
            file.body,
          )
        : missing(res);
    }
    const page = await pages.current(id);
    if (!page) return missing(res);
    if (page.removed !== null) {
      if (path === '/') return gone(res, page);
      if (path === '/_v') return json(res, 200, { removed: true });
      return missing(res);
    }
    if (path.startsWith('/_c/')) return content(req, res, page, path);
    const viewer = viewerOf(req, page, mode, account);
    if (path.startsWith('/_a/')) return owner(req, res, page, viewer, path, query);
    if (path === '/_v')
      return viewer.open
        ? json(res, 200, {
            removed: false,
            version: page.currentVersion,
            visibility: page.visibility,
            canManage: viewer.manage,
          })
        : json(res, 401, { error: 'Open the page again to sign in.' });
    if (mode === 'host' && path === '/_open') {
      const token = pages.redeemHandoff(query.get('g'), page.id);
      if (!token) return notice(res, 403, 'This sign-in link has expired. Open the page again.');
      const asked = query.get('v');
      res.setHeader(
        'Set-Cookie',
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MS / 1000}${secure ? '; Secure' : ''}`,
      );
      return send(res, 302, {
        Location: `/${asked && /^\d{1,6}$/.test(asked) ? `?v=${asked}` : ''}`,
      });
    }
    if (path !== '/') return missing(res);
    if (!viewer.open) {
      if (mode === 'path')
        return account === null
          ? send(res, 302, { Location: `/sign-in?next=${encodeURIComponent(`${prefix}/`)}` })
          : notice(res, 404, 'This page is not available to you.');
      if (!appOrigin) return notice(res, 404, 'This page is not available.');
      const asked = query.get('v');
      const url = `${appOrigin}/api/pages/open?page=${page.id}${asked && /^\d{1,6}$/.test(asked) ? `&v=${asked}` : ''}`;
      const nonce = randomBytes(16).toString('base64');
      return send(
        res,
        200,
        {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': HANDOFF_CSP(nonce),
          'X-Frame-Options': 'DENY',
        },
        handoffDocument(url, nonce),
      );
    }
    return shell(req, res, page, viewer, query, prefix, mode);
  }

  const handle = (req: IncomingMessage, res: ServerResponse, match: { id: string | null }) => {
    const url = new URL(req.url as string, 'http://page.invalid');
    return serve(req, res, {
      id: match.id,
      path: url.pathname,
      query: url.searchParams,
      mode: 'host',
    });
  };

  return { owns, handle, serve };
}
